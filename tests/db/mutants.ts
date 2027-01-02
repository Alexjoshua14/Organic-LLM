/**
 * Removes one database guard at a time and checks that the store suite fails. A guard nothing
 * notices is a guard nothing tests. Run by scripts/test-github-connections-db.sh.
 */
export {};

const container = process.env.GITHUB_TEST_PG_CONTAINER;

if (!container) throw new Error("Run this through scripts/test-github-connections-db.sh");
const original = await Bun.file("docs/migrations/github_app_connections.sql").text();

/** Replaces `find` inside one function only. */
function within(fn: string, find: string, replacement: string): string {
  const start = original.indexOf(`FUNCTION public.${fn}(`);
  const at = original.indexOf(find, start);
  const end = original.indexOf("\n$$;", start);

  if (start < 0 || at < 0 || at > end) throw new Error(`${fn}: mutant no longer matches the migration`);

  return original.slice(0, at) + replacement + original.slice(at + find.length);
}

const bump = "revision = revision + 1";
const mutants: [string, string][] = [
  ["owner writes are not serialized", within("github_lock_owner", "WHERE owner_id = p_owner FOR UPDATE;", "WHERE owner_id = p_owner; PERFORM pg_catalog.pg_sleep(0.05);")],
  ["shared-account decisions are not serialized", within("github_lock_accounts", "PERFORM pg_catalog.pg_advisory_xact_lock(\n      pg_catalog.hashtextextended('organic.github_account:' || account::text, 0));", "PERFORM pg_catalog.pg_sleep(0.05);")],
  ["replacing links reaches other owners", within("github_replace_links", "l.owner_id = p_owner", "true")],
  ["a stale check may save", within("github_commit_links", "g.revision <> p_revision", "false")],
  ["a check may save into another connection", within("github_commit_links", " AND connection_id = p_connection_id", "")],
  ["saving links doesn't void other checks", within("github_commit_links", bump, "revision = revision")],
  ["a sign-in survives Disconnect all", within("github_commit_sign_in", "g.epoch <> p_epoch", "false")],
  ["a stale sign-in may save", within("github_commit_sign_in", "g.revision <> p_revision", "false")],
  ["a waiting request follows to another account", within("github_commit_sign_in", "c.github_user_id = excluded.github_user_id AND ", "")],
  ["unlinking reaches other owners", within("github_unlink_installation", "WHERE owner_id = p_owner AND installation_id", "WHERE installation_id")],
  ["unlinking doesn't void running checks", within("github_unlink_installation", bump, "revision = revision")],
  ["unlinking isn't counted against an older Reconnect", within("github_unlink_installation", "unlinks = unlinks + 1", "unlinks = unlinks")],
  ["a revoke isn't announced", within("github_claim_revocation", "VALUES (p_github_user_id, 1, 1,", "VALUES (p_github_user_id, 1, 0,")],
  ["a second revoke isn't counted", within("github_claim_revocation", "serial = r.serial + 1", "serial = r.serial")],
  ["one revoke ending ends them all", within("github_end_revocation", "greatest(running - 1, 0)", "0")],
  ["a sign-in ignores a running revoke", within("github_commit_sign_in", "(revocation->>'running')::boolean", "false")],
  ["a sign-in ignores a revoke that came and went", within("github_commit_sign_in", "(revocation->>'serial')::bigint <> p_revocations", "false")],
  ["Disconnect all deletes everyone's links", within("github_disconnect_all", "DELETE FROM public.github_installation_links WHERE owner_id = p_owner", "DELETE FROM public.github_installation_links")],
  ["Disconnect all deletes everyone's connection", within("github_disconnect_all", "DELETE FROM public.github_connections WHERE owner_id = p_owner", "DELETE FROM public.github_connections")],
  ["Disconnect all doesn't void open sign-ins", within("github_disconnect_all", "epoch = epoch + 1", "epoch = epoch")],
  ["another user on the account isn't noticed", within("github_claim_revocation", "WHERE kind = 'app' AND github_user_id = p_github_user_id", "WHERE false")],
  ["a late notice drops a refreshed sign-in", within("github_drop_connection", "AND generation = p_generation", "")],
  ["a late notice drops a newer sign-in", within("github_drop_connection", " AND connection_id = p_connection_id", "")],
  ["a notice reaches every installation", within("github_set_installation_status", "WHERE owner_id = o AND installation_id = p_installation", "WHERE owner_id = o")],
  ["a notice changes disconnected links", within("github_set_installation_status", " AND status = ANY (p_only)", "")],
  ["a notice doesn't void running checks", within("github_set_installation_status", bump, "revision = revision")],
];

async function apply(sql: string) {
  const proc = Bun.spawn(
    ["docker", "exec", "-i", container!, "psql", "-q", "-U", "postgres", "-d", "github_test", "-v", "ON_ERROR_STOP=1"],
    { stdin: new Blob([sql]), stdout: "ignore", stderr: "pipe" }
  );

  if ((await proc.exited) !== 0) throw new Error(await new Response(proc.stderr).text());
}

/** Exit code and output of the store suite against whatever is applied now. */
async function suite() {
  const proc = Bun.spawn(
    [process.execPath, "--no-env-file", "test", "--preload", "./tests/db/preload.ts", "--timeout", "15000", "./tests/db/github-store.test.ts"],
    { stdout: "pipe", stderr: "pipe" }
  );
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);

  return { code, text: out + err };
}

let missed = 0;

try {
  for (const [name, sql] of mutants) {
    await apply(sql);
    const { code, text } = await suite();
    const failed = [...text.matchAll(/^\(fail\) (.*?)(?: \[|$)/gm)].map((match) => match[1]);
    // A crash or a missing database isn't a caught mutant: some tests must still pass.
    const ran = / [1-9]\d* pass/.test(text);

    if (code === 0 || !failed.length || !ran) {
      missed++;
      console.error(`MISSED  ${name}${ran ? "" : `\n${text.slice(-2000)}`}`);
    } else {
      console.log(`caught  ${name} (${failed.length} failing)`);
    }
  }
} finally {
  await apply(original);
}
const clean = await suite();

if (clean.code !== 0) throw new Error(`The suite fails on the real migration:\n${clean.text.slice(-3000)}`);
if (missed) throw new Error(`${missed} of ${mutants.length} removed guards went unnoticed`);
console.log(`All ${mutants.length} removed guards were noticed.`);
