/**
 * Opt-in companion to the migration checks. Uses only built-in fiction, an already
 * installed image and two single-user backends in one disposable container.
 * No connections, ports, host mounts, credentials or access to an application database.
 */
import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

import { runMemoryEvaluation } from "@/lib/evals/memory/run";
import { summarizeArm } from "@/lib/evals/memory/score";
import { MemoryEvalRunSchema } from "@/lib/evals/memory/types";

const reopen = [
  "data=$(mktemp -d)",
  "bin=/usr/lib/postgresql/17/bin",
  '"$bin/initdb" -D "$data" -A trust --locale=C -E UTF8 >/dev/null',
  '"$bin/postgres" --single -D "$data" -j postgres',
  // Use hex so the backend's display format cannot escape Unicode, quotes or newlines.
  '"$bin/postgres" --single -D "$data" -j postgres <<\\SQL',
  "set role service_role;",
  "",
  "select 'RUN_START' || encode(convert_to(artifact::text,'utf8'),'hex') || 'RUN_END'",
  "from public.memory_eval_runs where status='completed';",
  "",
  "SQL",
].join("\n");

test("a full fictional run survives reopening Postgres and its totals still reconcile", async () => {
  const run = await runMemoryEvaluation();
  expect(run.metadata.simulated).toBe(true);

  // Standalone Postgres with -j separates commands at a semicolon followed by a blank line.
  const migration = readFileSync("docs/migrations/memory_evals.sql", "utf8").replace(
    /\n\s*\n/g,
    "\n"
  );
  const encoded = Buffer.from(JSON.stringify(run)).toString("hex");
  const input = [
    "create role anon; create role authenticated; create role service_role bypassrls;",
    migration,
    "set role service_role;",
    `insert into memory_eval_runs(id, request_id, mode) values ('${run.id}', gen_random_uuid(), 'offline');`,
    `update memory_eval_runs set status='completed', finished_at=now(),
       artifact=convert_from(decode('${encoded}', 'hex'), 'utf8')::jsonb
     where id='${run.id}' and status='running';`,
    "",
  ].join("\n\n");
  const db = spawnSync(
    "docker",
    [
      "run",
      "--rm",
      "-i",
      "--pull",
      "never",
      "--network",
      "none",
      "--user",
      "postgres",
      "--entrypoint",
      "sh",
      "postgres:17",
      "-ec",
      reopen,
    ],
    { input, encoding: "utf8", maxBuffer: 12 * 1024 * 1024, timeout: 60_000 }
  );

  if (db.error) throw db.error;
  expect(db.status).toBe(0);
  expect(db.stderr).not.toMatch(/ERROR:|FATAL:|PANIC:/);

  const hex = db.stdout.match(/RUN_START([0-9a-f]+)RUN_END/)?.[1];
  if (!hex) throw new Error("No completed run after database reopen");
  const restored = MemoryEvalRunSchema.parse(JSON.parse(Buffer.from(hex, "hex").toString("utf8")));

  expect(restored).toEqual(run);
  for (const summary of restored.summaries)
    expect(summarizeArm(summary.arm, restored.cases)).toEqual(summary);
}, 90_000);
