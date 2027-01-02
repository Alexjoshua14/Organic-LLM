/** One Organic server process: the production service and store, with a fake GitHub over HTTP. */
import type { GithubAppServiceDeps } from "@/lib/github/app/service";

import { githubConnectionStore as store } from "@/lib/connectors/github-connection-store";
import { GithubAppError } from "@/lib/github/app/api";
import {
  activeAuthorization,
  completeGithubAuthorization,
  disconnectGithub,
  githubConnectionStatus,
  resolveGithubRepoAccess,
} from "@/lib/github/app/service";
import { testAppConfig } from "@/tests/helpers/github-app-fakes";

const github = process.env.FAKE_GITHUB_URL!;
const deps: GithubAppServiceDeps = {
  config: testAppConfig(),
  store,
  fetch: (input, init) => fetch(`${github}/${input.replace("https://", "")}`, init),
};

export type WorkerRequest = { id: number; op: keyof typeof ops; owner: string; args?: string[] };
export type WorkerReply = { id: number; value?: unknown; error?: string };

const ops = {
  status: (owner: string) => githubConnectionStatus(deps, owner),
  disconnect: (owner: string, installation?: string) =>
    disconnectGithub(deps, owner, installation ? Number(installation) : undefined),
  read: (owner: string, account: string, repo: string) =>
    resolveGithubRepoAccess(deps, owner, account, repo),
  signIn: (owner: string, code: string, epoch: string) =>
    completeGithubAuthorization(deps, owner, {
      code,
      redirectUri: "https://app.example.test/callback",
      verifier: "v".repeat(48),
      epoch: Number(epoch),
    }),
  async refresh(owner: string) {
    const stored = await store.load(owner);

    if (stored?.kind !== "app") throw new GithubAppError("reconnect");

    return (await activeAuthorization(deps, stored.authorization, true)).tokens.accessToken;
  },
};

process.on("message", async (message: WorkerRequest) => {
  const run = ops[message.op] as (owner: string, ...args: string[]) => Promise<unknown>;
  const reply: WorkerReply = { id: message.id };

  try {
    reply.value = await run(message.owner, ...(message.args ?? []));
  } catch (error) {
    reply.error = error instanceof GithubAppError ? error.code : "storage";
  }
  process.send!(reply);
});
process.send!({ id: 0 });
