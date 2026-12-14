import "server-only";

import { githubConnection, type GithubConnection } from "@/lib/github/connection";
import { githubMcpSession, githubMcpValue } from "@/lib/github/mcp-session";
import { GITHUB_LIST_CAPS, parseGithubPath } from "@/lib/github/policy";
import {
  commitFromApi,
  createGithubReadClient,
  entryFromContents,
  GithubApiError,
  pullFromApi,
  type GithubReadClient,
} from "@/lib/github/read-client";

function list<T>(value: unknown, parse: (entry: unknown) => T | null, cap: number): T[] {
  if (!Array.isArray(value)) throw new Error("Expected a list");

  return value.slice(0, cap).map((entry) => {
    const item = parse(entry);

    if (item === null) throw new Error("Missing required fields");

    return item;
  });
}

/** Validate the identity and every selected repository before replacing a saved token. */
export async function verifyGithubConnection(
  input: Pick<GithubConnection, "token" | "repos">,
  fetchImpl: typeof fetch = fetch
): Promise<GithubConnection> {
  return githubMcpSession(
    input.token,
    async (call) => {
      const me = githubMcpValue(await call("get_me", {})) as { login?: unknown } | null;
      const record = githubConnection.safeParse({
        ...input,
        login: me?.login,
        verifiedAt: new Date().toISOString(),
      });

      if (!record.success) throw new Error("Invalid account");
      const client = createGithubReadClient({ token: input.token, fetchImpl });

      for (const name of record.data.repos) {
        const [owner, repo] = name.split("/");
        const meta = await client.repo(owner, repo);

        if (meta.fullName.toLowerCase() !== name) throw new Error("Repository changed");
        const pulls = await call("list_pull_requests", { owner, repo, state: "open", perPage: 1 });

        list(githubMcpValue(pulls), pullFromApi, 1);
        if (meta.pushedAt) {
          const commits = await call("list_commits", { owner, repo, perPage: 1 });

          list(githubMcpValue(commits), commitFromApi, 1);
        }
      }

      return record.data;
    },
    fetchImpl
  );
}

/**
 * Use the hosted read tools for source, history and PRs. Keep the existing typed REST
 * projections for metadata, patches, reviews and exact CI pagination on the same credential.
 * No caller-supplied URLs, resource links or arbitrary tool arguments cross this boundary.
 */
export function createGithubMcpReadClient(
  account: GithubConnection,
  fetchImpl: typeof fetch = fetch
): GithubReadClient {
  function selected(owner: string, repo: string) {
    if (!account.repos.includes((owner + "/" + repo).toLowerCase())) {
      throw new GithubApiError(403, "Repository is outside the connection.");
    }

    return { owner, repo };
  }
  const rest = createGithubReadClient({ token: account.token, fetchImpl });
  const session = <T>(read: Parameters<typeof githubMcpSession<T>>[1]) =>
    githubMcpSession(account.token, read, fetchImpl);

  const contents: GithubReadClient["contents"] = async (owner, repo, path, ref) => {
    const names = selected(owner, repo);
    const safePath = path === "" ? "" : parseGithubPath(path);

    if (safePath === null) throw new GithubApiError(400, "Invalid path");

    return session(async (call) => {
      const result = await call("get_file_contents", {
        ...names,
        path: safePath,
        ...(ref ? { ref } : {}),
      });
      const parts = Array.isArray(result.content) ? result.content : [];
      const file = parts.find((item) => item.type === "resource");

      if (!file && parts.some((item) => item.type === "resource_link")) {
        throw new GithubApiError(422, "GitHub returned a link instead of inline contents.");
      }

      if (file?.type === "resource") {
        const resource = file.resource;

        if (
          !("text" in resource) ||
          typeof resource.text !== "string" ||
          resource.text.includes("\0")
        ) {
          throw new Error("Binary file");
        }

        return {
          kind: "file" as const,
          path: safePath,
          htmlUrl: null,
          text: resource.text,
          size: Buffer.byteLength(resource.text),
          truncated: false,
        };
      }
      // A resource_link for a large file is never fetched.
      const raw = githubMcpValue(result);
      const cap = GITHUB_LIST_CAPS.directoryEntries;

      return {
        kind: "directory" as const,
        path: safePath,
        entries: list(raw, entryFromContents, cap),
        truncated: Array.isArray(raw) && raw.length > cap,
      };
    });
  };

  return {
    contents,
    repo: (owner, repo) => {
      selected(owner, repo);

      return rest.repo(owner, repo);
    },
    async rootEntries(owner, repo, ref) {
      const root = await contents(owner, repo, "", ref);

      if (root.kind !== "directory") throw new GithubApiError(502, "Expected repository root");

      return root.entries;
    },
    async commits(owner, repo, ref, limit) {
      const names = selected(owner, repo);
      const perPage = Math.min(GITHUB_LIST_CAPS.commits, Math.max(1, limit));

      return session(async (call) =>
        list(
          githubMcpValue(
            await call("list_commits", { ...names, perPage, ...(ref ? { sha: ref } : {}) })
          ),
          commitFromApi,
          perPage
        )
      );
    },
    async pulls(owner, repo, state, limit) {
      const names = selected(owner, repo);
      const perPage = Math.min(GITHUB_LIST_CAPS.pulls, Math.max(1, limit));

      return session(async (call) =>
        list(
          githubMcpValue(
            await call("list_pull_requests", {
              ...names,
              state,
              perPage,
              sort: "updated",
              direction: "desc",
            })
          ),
          pullFromApi,
          perPage
        )
      );
    },
    async pull(owner, repo, number) {
      const names = selected(owner, repo);

      return session(async (call) => {
        const value = githubMcpValue(
          await call("pull_request_read", { ...names, method: "get", pullNumber: number })
        );
        const record = pullFromApi(value);

        if (!record || record.number !== number) throw new Error("Invalid pull request");

        return record;
      });
    },
    pullFiles(owner, repo, number) {
      selected(owner, repo);

      return rest.pullFiles(owner, repo, number);
    },
    reviews(owner, repo, number) {
      selected(owner, repo);

      return rest.reviews(owner, repo, number);
    },
    checkRuns(owner, repo, sha) {
      selected(owner, repo);

      return rest.checkRuns(owner, repo, sha);
    },
    commitStatuses(owner, repo, sha) {
      selected(owner, repo);

      return rest.commitStatuses(owner, repo, sha);
    },
  };
}
