import { githubConnectionHandler } from "@/lib/api/github-connection-handler";
import { requireProfileActor } from "@/lib/api/profile-actor";
import { githubConnectionStore } from "@/lib/connectors/github-connection-store";
import { verifyGithubConnection } from "@/lib/github/mcp-read-client";
import { checkExternalFetchLimit } from "@/lib/rate-limit/external-fetch";

const handle = githubConnectionHandler({
  actor: requireProfileActor,
  limit: checkExternalFetchLimit,
  store: githubConnectionStore,
  verify: verifyGithubConnection,
});

export { handle as GET, handle as POST, handle as DELETE };
