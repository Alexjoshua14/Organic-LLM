import type { GithubAppConfig } from "@/lib/github/app/config";
import type { GithubUserTokens } from "@/lib/github/app/api";
import type { GithubAppServiceDeps } from "@/lib/github/app/service";
import type {
  GithubAppAuthorization,
  GithubConnectionStore,
  GithubInstallationLink,
  GithubStoredConnection,
} from "@/lib/github/app/types";
import type { GithubConnection } from "@/lib/github/connection";

import { generateKeyPairSync, randomUUID } from "node:crypto";

/** Synthetic profile ids and GitHub identities. Nothing here is real. */
export const ALICE = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
export const BOB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

let key: string | null = null;

export function testAppConfig(): GithubAppConfig {
  key ??= generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({
    type: "pkcs1",
    format: "pem",
  }) as string;

  return {
    appId: "4242",
    slug: "organic-test",
    clientId: "Iv1.testclient",
    clientSecret: "test-client-secret",
    privateKey: key,
    webhookSecret: "test-webhook-secret",
  };
}

type FakeInstallation = {
  id: number;
  login: string;
  type: "User" | "Organization";
  suspended?: boolean;
  selection?: "all" | "selected";
  repos: string[];
};

type FakeUser = { id: number; login: string; installations: number[]; canRead: string[] };

/**
 * A small in-memory GitHub: OAuth code and refresh exchanges, /user, /user/installations,
 * repository visibility, installation token mints and grant revocation.
 */
export function fakeGithub() {
  const installations = new Map<number, FakeInstallation>();
  const users = new Map<number, FakeUser>();
  const accessTokens = new Map<string, number>();
  const codes = new Map<string, number>();
  const refreshTokens = new Map<string, number>();
  const calls: { url: string; method: string; body?: unknown; auth?: string | null }[] = [];
  let serial = 0;
  const gh = {
    installations,
    users,
    calls,
    revoked: [] as string[],
    expiresIn: 8 * 3600 as number | null,
    failRefresh: false,
    issue(userId: number): GithubUserTokens & { refreshToken: string } {
      serial++;
      const accessToken = `ghu_access${serial}x`;
      const refreshToken = `ghr_refresh${serial}x`;

      accessTokens.set(accessToken, userId);
      refreshTokens.set(refreshToken, userId);

      return { accessToken, refreshToken, expiresAt: null, refreshExpiresAt: null };
    },
    code(userId: number): string {
      const code = `code-${++serial}`;

      codes.set(code, userId);

      return code;
    },
    kill(token: string) {
      accessTokens.delete(token);
    },
    mints: () => calls.filter((call) => call.url.includes("/access_tokens")),
    fetch: async (input: string, init: RequestInit = {}): Promise<Response> => {
      const url = new URL(input);
      const method = init.method ?? "GET";
      const auth = new Headers(init.headers).get("authorization");
      const body = init.body ? JSON.parse(String(init.body)) : undefined;

      calls.push({ url: url.pathname + url.search, method, body, auth });
      const json = (status: number, value: unknown, headers: Record<string, string> = {}) =>
        new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json", ...headers } });

      if (url.pathname === "/login/oauth/access_token") {
        let userId: number | undefined;

        if (body.grant_type === "refresh_token") {
          userId = gh.failRefresh ? undefined : refreshTokens.get(body.refresh_token);
          refreshTokens.delete(body.refresh_token);
        } else {
          userId = codes.get(body.code);
          codes.delete(body.code);
          if (!body.code_verifier) userId = undefined;
        }
        if (userId === undefined) return json(200, { error: "bad_verification_code" });
        const issued = gh.issue(userId);

        return json(200, {
          access_token: issued.accessToken,
          refresh_token: issued.refreshToken,
          ...(gh.expiresIn ? { expires_in: gh.expiresIn, refresh_token_expires_in: 15_000_000 } : {}),
        });
      }

      if (url.pathname.startsWith("/app/installations/") && url.pathname.endsWith("/access_tokens")) {
        const id = Number(url.pathname.split("/")[3]);
        const installation = installations.get(id);

        if (!auth?.startsWith("Bearer ey")) return json(401, {});
        if (!installation) return json(404, {});
        if (!body.repositories.every((repo: string) => installation.repos.includes(repo))) {
          return json(422, {});
        }

        return json(201, {
          token: `ghs_install${++serial}x`,
          expires_at: new Date(Date.now() + 3600_000).toISOString(),
        });
      }

      if (url.pathname.startsWith("/applications/")) {
        gh.revoked.push(body.access_token);
        accessTokens.delete(body.access_token);

        return new Response(null, { status: 204 });
      }

      const token = auth?.replace(/^Bearer /, "") ?? "";
      const userId = accessTokens.get(token);
      const user = userId === undefined ? undefined : users.get(userId);

      if (!user) return json(401, { message: "Bad credentials" });
      if (url.pathname === "/user") return json(200, { id: user.id, login: user.login });
      if (url.pathname === "/user/installations") {
        return json(200, {
          installations: user.installations.flatMap((id) => {
            const installation = installations.get(id);

            return installation
              ? [
                  {
                    id,
                    app_id: 4242,
                    account: { login: installation.login, type: installation.type },
                    suspended_at: installation.suspended ? "2026-12-01T00:00:00Z" : null,
                    repository_selection: installation.selection ?? "selected",
                  },
                ]
              : [];
          }),
        });
      }
      const repos = url.pathname.match(/^\/user\/installations\/(\d+)\/repositories$/);

      if (repos) {
        const installation = installations.get(Number(repos[1]));

        return installation ? json(200, { total_count: installation.repos.length }) : json(404, {});
      }
      const repo = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)$/);

      if (repo) {
        return user.canRead.includes(`${repo[1]}/${repo[2]}`.toLowerCase())
          ? json(200, { full_name: `${repo[1]}/${repo[2]}` })
          : json(404, {});
      }

      return json(404, {});
    },
  };

  return gh;
}

/** The Supabase store's semantics in memory: upsert replaces, rotation compares and swaps. */
export function memoryStore() {
  const rows = new Map<string, GithubStoredConnection>();
  const links = new Map<string, Map<number, GithubInstallationLink>>();
  const linksFor = (owner: string) => {
    if (!links.has(owner)) links.set(owner, new Map());

    return links.get(owner)!;
  };
  const store: GithubConnectionStore & {
    rows: typeof rows;
    links: typeof links;
    putLegacy(owner: string, record: GithubConnection, createdAt?: string): void;
  } = {
    rows,
    links,
    putLegacy(owner, record, createdAt = new Date().toISOString()) {
      rows.set(owner, { kind: "pat", legacy: { owner, createdAt, record } });
    },
    async load(owner) {
      return structuredClone(rows.get(owner) ?? null);
    },
    async saveAuthorization(owner, value) {
      const authorization: GithubAppAuthorization = {
        owner,
        ...value,
        connectionId: randomUUID(),
        generation: 0,
        pendingOrgRequestAt: null,
      };

      rows.set(owner, { kind: "app", authorization });

      return structuredClone(authorization);
    },
    async rotateTokens(owner, expected, tokens) {
      const row = rows.get(owner);

      if (
        row?.kind !== "app" ||
        row.authorization.connectionId !== expected.connectionId ||
        row.authorization.generation !== expected.generation
      ) {
        return null;
      }
      row.authorization = { ...row.authorization, tokens, generation: expected.generation + 1 };

      return structuredClone(row.authorization);
    },
    async setPendingOrgRequest(owner, at) {
      const row = rows.get(owner);

      if (row?.kind === "app") row.authorization.pendingOrgRequestAt = at;
    },
    async removeConnection(owner) {
      rows.delete(owner);
    },
    async listLinks(owner) {
      return structuredClone([...linksFor(owner).values()]);
    },
    async saveLinks(owner, next) {
      for (const link of next) linksFor(owner).set(link.installationId, structuredClone(link));
    },
    async removeLinks(owner) {
      links.delete(owner);
    },
    async setStatusForInstallation(installationId, status, only) {
      for (const map of links.values()) {
        const link = map.get(installationId);

        if (link && (!only || only.includes(link.status))) link.status = status;
      }
    },
    async setRepoCountForInstallation(installationId, repoSelection, repoCount) {
      for (const map of links.values()) {
        const link = map.get(installationId);

        if (link) Object.assign(link, { repoSelection, repoCount });
      }
    },
    async ownersForGithubUser(githubUserId) {
      return [...rows.values()].flatMap((row) =>
        row.kind === "app" && row.authorization.githubUserId === githubUserId ? [row.authorization.owner] : []
      );
    },
  };

  return store;
}

export function serviceDeps(
  gh: ReturnType<typeof fakeGithub>,
  store: ReturnType<typeof memoryStore>,
  now?: () => number
): GithubAppServiceDeps {
  return { config: testAppConfig(), store, fetch: gh.fetch, ...(now ? { now } : {}) };
}
