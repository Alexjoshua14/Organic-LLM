import { expect, test } from "bun:test";
import { SQL } from "bun";

// Opt in with a disposable database and the same roles as usage-ledger-migration.test.ts.
const url = process.env.USAGE_LEDGER_TEST_DATABASE_URL;
const migration = (name: string) =>
  Bun.file(new URL(`../../docs/migrations/${name}.sql`, import.meta.url)).text();
const first = "00000000-0000-4000-8000-000000000011";
const second = "00000000-0000-4000-8000-000000000022";

(url ? test : test.skip)(
  "Strata usage is service-only and app totals reconcile with owner costs",
  async () => {
    const schema = "strata_usage_" + crypto.randomUUID().replaceAll("-", "");
    const db = new SQL(url!);
    const rollback = new Error("Roll back usage fixtures");
    const [base, legacy, analytics] = await Promise.all(
      ["llm_usage_events", "admin_token_analytics", "strata_usage_analytics"].map(migration)
    );
    const scope = (sql: string) =>
      sql.replace(/^(BEGIN|COMMIT);$/gm, "").replaceAll("public.", schema + ".");
    const start = "2026-11-01T00:00:00Z";
    const end = "2026-11-08T05:00:00Z";
    const period = `'${start}','${end}'`;
    try {
      await db.begin(async (tx) => {
        await tx
          .unsafe(
            `
        CREATE SCHEMA ${schema};
        GRANT USAGE ON SCHEMA ${schema} TO anon,authenticated,service_role;
        CREATE TABLE ${schema}.profiles(id uuid PRIMARY KEY);
        CREATE FUNCTION ${schema}.current_profile_id() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
        INSERT INTO ${schema}.profiles VALUES ('${first}'),('${second}');
      `
          )
          .simple();
        await tx
          .unsafe(
            base.replace(
              /\b(llm_usage_events|current_profile_id|profiles)\b/g,
              (name) => schema + "." + name
            )
          )
          .simple();
        await tx.unsafe(scope(legacy)).simple();
        await tx.unsafe(scope(analytics)).simple();
        await tx.unsafe(scope(analytics)).simple();
        await tx.unsafe(`GRANT SELECT ON ${schema}.llm_usage_events TO service_role`);
        await tx.unsafe(`INSERT INTO ${schema}.llm_usage_events
        (owner_id,created_at,surface,operation,route,model_id,input_tokens,cached_input_tokens,cache_reported,
          output_tokens,reasoning_tokens,audio_input_tokens,audio_output_tokens,cost_usd)
        VALUES
        ('${first}','${start}','stage','strata.create','/api/prototypes/strata','a',500,350,true,100,20,0,0,0.001002),
        ('${second}','${start}','stage','strata.create','/api/prototypes/strata','a',500,0,null,100,20,0,0,0.003002),
        ('${second}','2026-11-01T22:30:00-05:00','chat','chat','/api/chat','b',0,0,true,0,0,0,0,0.012345),
        ('${first}','2026-11-02T00:00:00Z','speak','speak-realtime','/api/ai/speak','a',2,1,true,10,0,3,30,0.000001),
        ('${second}','2026-11-03T00:00:00Z',null,'llm/strata-link-block-summary',null,'a',20,40,true,5,0,0,0.000007),
        ('${first}','2026-11-03T00:00:00Z','stage','chat','/api/chat','b',10,0,true,5,0,0,0.000003),
        ('${first}','${end}','stage','strata.create','/api/prototypes/strata','a',50,35,true,10,0,0,0,120.000000),
        ('${second}','2026-10-31T23:59:59Z','chat','chat','/api/chat','b',20,0,true,0,0,0,0,0.261290)`);
        const app = `SELECT * FROM ${schema}.admin_usage_analytics(NULL,${period})`;
        const owner = `SELECT * FROM ${schema}.admin_usage_analytics('${first}',${period})`;
        const users = `SELECT * FROM ${schema}.admin_usage_profiles(${period},NULL,NULL)`;
        for (const role of ["anon", "authenticated"]) {
          await tx.unsafe("SET LOCAL ROLE " + role);
          for (const sql of [
            app,
            owner,
            users,
            `SELECT ${schema}.admin_usage_surface('stage','strata.create',NULL)`,
          ]) {
            let denied: unknown;
            try {
              await tx.savepoint(async (sp) => {
                await sp.unsafe(sql);
              });
            } catch (error) {
              denied = error;
            }
            expect(denied).toMatchObject({ errno: "42501" });
          }
          await tx.unsafe("RESET ROLE");
        }
        await tx.unsafe("SET LOCAL ROLE service_role");
        const rows = await tx.unsafe(app);
        expect(rows).toHaveLength(5);
        expect(rows[0].surface).toBe("strata");
        expect(rows[0]).not.toHaveProperty("owner_id");
        expect(
          ["input", "cached", "uncached", "unknown", "output", "reasoning", "cost_micros"].map(
            (k) => Number(rows[0][k])
          )
        ).toEqual([1000, 350, 150, 500, 200, 40, 4004]);
        expect(rows.find((row) => row.surface === "chat")?.day).toBe("2026-11-02");
        const speech = rows.find((row) => row.surface === "speak");
        expect(Number(speech?.unknown)).toBe(5);
        expect(Number(speech?.output)).toBe(40);
        expect(
          Number(rows.find((row) => row.operation === "llm/strata-link-block-summary")?.unknown)
        ).toBe(20);
        const sum = (values: { cost_micros: number | string }[]) =>
          values.reduce((n, row) => n + Number(row.cost_micros), 0);
        expect(sum(rows)).toBe(16360);
        expect(sum(await tx.unsafe(owner))).toBe(1006);
        expect(sum(await tx.unsafe(users))).toBe(16360);
        const filtered = await tx.unsafe(
          `SELECT * FROM ${schema}.admin_usage_profiles(${period},'strata','a')`
        );
        expect(filtered.map((r) => [r.owner_id, Number(r.cost_micros)])).toEqual([
          [second, 3009],
          [first, 1002],
        ]);
        throw rollback;
      });
      throw new Error("Expected rollback");
    } catch (error) {
      if (error !== rollback) throw error;
    } finally {
      await db.close();
    }
  }
);
