/**
 * Removes one rule at a time from the connection code and checks that the lifecycle suite fails.
 * In memory, so it needs no database: `bun --no-env-file tests/db/service-mutants.ts`.
 */
export {};

const SERVICE = "lib/github/app/service.ts";
const HANDLERS = "lib/api/github-app-handlers.ts";
const STATE = "lib/github/app/connect-state.ts";
const API = "lib/github/app/api.ts";

const mutants: [name: string, file: string, find: string, replacement: string][] = [
  ["an older Reconnect overrides a later disconnect", SERVICE, "options.relink !== undefined && from.guard.unlinks !== clicked", "false"],
  ["an older install overrides a later disconnect", SERVICE, "input.relink?.unlinks === guard.unlinks ?", "input.relink ?"],
  ["any sign-in relinks what was disconnected", SERVICE, 'previous?.status === "unlinked" && options.relink !== id', "false"],
  ["a reinstall relinks what was disconnected", SERVICE, "link.accountId === installation.accountId", "false"],
  ["a sign-in doesn't wait for a revoke", SERVICE, "if (!running) return serial;", "return serial;"],
  ["a revoke is never declared over", SERVICE, "if (!shared) await deps.store.endRevocation(discarded.githubUserId).catch(() => undefined);", ""],
  ["one user leaving ends everyone's grant", SERVICE, 'const scope = shared ? "token" : "grant";', 'const scope = "grant" as const;'],
  ["the replaced sign-in is left alive", SERVICE, "if (replaced) await releaseGithubTokens(deps, replaced);", ""],
  ["a refused sign-in is left alive", SERVICE, "if (!mayBeSaved) await releaseGithubTokens(deps, unused);", ""],
  ["a read goes ahead after a disconnect", SERVICE, "await assertStillLinked(deps, checked.auth, link.installationId);", ""],
  ["a cached token skips the user's own access", SERVICE, "assertGithubUserCanRead(token, owner, repo, deps.fetch)", "Promise.resolve(void token)"],
  ["cached tokens are shared between connections", SERVICE, "${auth.connectionId}:${id}:${repo", "${id}:${repo"],
  ["a switched account keeps the old one's links", SERVICE, "switched ? [] : await", "await"],
  ["every disconnect claims it was revoked", SERVICE, '!confirmed ? "unconfirmed" : ', ""],
  ["an expired token is never refreshed to revoke it", SERVICE, "if (!tokens.refreshToken) return false;", "return false;"],
  ["a lost refresh reports Reconnect at once", SERVICE, "const elsewhere = await awaitSuccessor(deps, auth, at);", "const elsewhere = null as GithubAppAuthorization | null;"],
  ["a read isn't retried on a new sign-in", SERVICE, "const again = await repoAccess(deps, profileId, current, owner, repo);", "const again = null;"],
  ["a read that was disconnected falls back after a retry", SERVICE, "if (!again) throw error;", ""],
  ["a suspended account falls back once the grant is gone", SERVICE, 'if (pick(from.links) || pick(from.links, "suspended"))', "if (pick(from.links))"],
  ["a notice drops the sign-in without asking GitHub", SERVICE, 'await withUserToken(deps, auth, (token) => readGithubUser(token, deps.fetch));\n\n    return "kept";', 'throw new GithubAppError("reconnect");'],
  ["GitHub's 404 counts as revoked", API, "if (response.status === 404 || response.status === 422) return false;", "if (response.status === 404 || response.status === 422) return true;"],
  ["an outside link can finish an install", HANDLERS, '{ allowMissingState: setup === "request" }', "{ allowMissingState: true }"],
  ["the state isn't compared", STATE, "if (a.length !== b.length || !timingSafeEqual(a, b)) return null;", ""],
];

async function run(mutant: (typeof mutants)[number] | null) {
  const [, file, find, replacement] = mutant ?? ["", SERVICE, "export async function disconnectGithub(", "export async function disconnectGithub("];
  const proc = Bun.spawn(
    [process.execPath, "--no-env-file", "test", "--preload", "./tests/db/mutate-service.ts", "./tests/unit/github-connection-lifecycle.test.ts"],
    {
      env: { ...process.env, GITHUB_MUTANT: JSON.stringify({ file, find, replacement }), ORGANIC_LLM_ROOT_SECRET: "synthetic-root-secret", NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:9", SUPABASE_SERVICE_ROLE_KEY: "synthetic" },
      stdout: "pipe",
      stderr: "pipe",
    }
  );
  const [out, err, code] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
  const text = out + err;

  return { code, text, failed: [...text.matchAll(/^\(fail\) /gm)].length, ran: / [1-9]\d* pass/.test(text) };
}

const clean = await run(null);

if (clean.code !== 0) throw new Error(`The suite fails on the real code:\n${clean.text.slice(-3000)}`);
let missed = 0;
const queue = [...mutants];

await Promise.all(
  Array.from({ length: 2 }, async () => {
    for (let mutant = queue.shift(); mutant; mutant = queue.shift()) {
      const { failed, ran, text } = await run(mutant);

      // A module that no longer loads isn't a caught mutant: some tests must still pass.
      if (!failed || !ran) {
        missed++;
        console.error(`MISSED  ${mutant[0]}${ran ? "" : `\n${text.slice(-1500)}`}`);
      } else {
        console.log(`caught  ${mutant[0]} (${failed} failing)`);
      }
    }
  })
);
if (missed) throw new Error(`${missed} of ${mutants.length} removed rules went unnoticed`);
console.log(`All ${mutants.length} removed rules were noticed.`);
