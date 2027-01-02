import type { GithubAppConfig } from "@/lib/github/app/config";
import type { GithubUserTokens } from "@/lib/github/app/api";
import type { GithubAppServiceDeps } from "@/lib/github/app/service";
import type {
  GithubAppAuthorization,
  GithubConnectionStore,
  GithubDiscardedTokens,
  GithubGuard,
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
  /** The account's numeric id; defaults to one derived from the login. */
  accountId?: number;
  suspended?: boolean;
  selection?: "all" | "selected";
  repos: string[];
};

type FakeUser = { id: number; login: string; installations: number[]; canRead: string[] };

/** A stable synthetic account id per login, so a reinstall keeps it. */
export function fakeAccountId(login: string): number {
  return [...login.toLowerCase()].reduce((sum, char) => sum * 31 + char.charCodeAt(0), 7) % 1_000_003;
}

/**
 * A small in-memory GitHub that follows its documented rules: a refresh retires both old tokens,
 * revoking needs a live token, `/grant` ends every token of that user and `/token` ends one,
 * repository counts are per user, and an installation token reads only its own repository.
 */
export function fakeGithub() {
  const installations = new Map<number, FakeInstallation>();
  const users = new Map<number, FakeUser>();
  const accessTokens = new Map<string, number>();
  const refreshTokens = new Map<string, { user: number; access: string }>();
  const codes = new Map<string, number>();
  const installationTokens = new Map<string, string>();
  const holds: { match: RegExp; gate: Promise<void>; hit: () => void; before: boolean }[] = [];
  const calls: { url: string; method: string; body?: unknown; auth?: string | null }[] = [];
  let serial = 0;

  const issue = (userId: number): GithubUserTokens & { refreshToken: string } => {
    serial++;
    const accessToken = `ghu_access${serial}x`;
    const refreshToken = `ghr_refresh${serial}x`;

    accessTokens.set(accessToken, userId);
    refreshTokens.set(refreshToken, { user: userId, access: accessToken });

    return { accessToken, refreshToken, expiresAt: null, refreshExpiresAt: null };
  };
  const endToken = (access: string) => {
    accessTokens.delete(access);
    for (const [token, entry] of refreshTokens) if (entry.access === access) refreshTokens.delete(token);
  };
  const reposOf = (installation: FakeInstallation, user: FakeUser) =>
    installation.repos.filter((repo) =>
      user.canRead.includes(`${installation.login}/${repo}`.toLowerCase())
    );

  const gh = {
    installations,
    users,
    calls,
    /** Tokens GitHub confirmed revoking, with the endpoint used. */
    revoked: [] as { scope: "grant" | "token"; token: string }[],
    expiresIn: (8 * 3600) as number | null,
    /** Old `owner/repo` names, which GitHub answers with a redirect. */
    renamed: new Set<string>(),
    /** The refresh endpoint refuses the token, as after a revoke. */
    failRefresh: false,
    /** The refresh endpoint is down. */
    refreshDown: false,
    issue,
    code(userId: number): string {
      const code = `code-${++serial}`;

      codes.set(code, userId);

      return code;
    },
    /** One access token stops working, for example because it expired. */
    kill(token: string) {
      accessTokens.delete(token);
    },
    /** The user revokes the App on GitHub: every token of theirs ends. */
    endGrant(userId: number) {
      for (const [token, user] of accessTokens) if (user === userId) endToken(token);
      for (const [token, entry] of refreshTokens) if (entry.user === userId) refreshTokens.delete(token);
    },
    liveTokens: (userId: number) => [...accessTokens.values()].filter((id) => id === userId).length,
    isLive: (token: string) => accessTokens.has(token),
    mints: () => calls.filter((call) => call.url.includes("/access_tokens")),
    /**
     * Holds the next matching call after GitHub has decided its answer. Await `reached`, change
     * something, then `release` it: the caller now acts on an answer that is out of date. With
     * `before`, the request itself is slow: GitHub decides only after the release.
     */
    hold(match: RegExp, before = false) {
      let release!: () => void;
      let hit!: () => void;
      const gate = new Promise<void>((resolve) => (release = resolve));
      const reached = new Promise<void>((resolve) => (hit = resolve));

      holds.push({ match, gate, hit, before });

      return { reached, release };
    },
    fetch: async (input: string, init: RequestInit = {}): Promise<Response> => {
      const url = new URL(input);
      const index = holds.findIndex((entry) => entry.match.test(url.pathname));
      const held = index >= 0 ? holds.splice(index, 1)[0] : null;

      if (held?.before) {
        held.hit();
        await held.gate;
      }
      const response = answer(url, init);

      if (held && !held.before) {
        held.hit();
        await held.gate;
      }

      return response;
    },
  };

  function answer(url: URL, init: RequestInit): Response {
    const method = init.method ?? "GET";
    const auth = new Headers(init.headers).get("authorization");
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    const json = (status: number, value: unknown) => Response.json(value, { status });

    calls.push({ url: url.pathname + url.search, method, body, auth });

    if (url.pathname === "/login/oauth/access_token") {
      let userId: number | undefined;

      if (body.grant_type === "refresh_token") {
        if (gh.refreshDown) return json(503, {});
        const old = gh.failRefresh ? undefined : refreshTokens.get(body.refresh_token);

        if (!old) return json(200, { error: "bad_refresh_token" });
        endToken(old.access);
        userId = old.user;
      } else {
        userId = body.code_verifier ? codes.get(body.code) : undefined;
        codes.delete(body.code);
      }
      if (userId === undefined) return json(200, { error: "bad_verification_code" });
      const issued = issue(userId);

      return json(200, {
        access_token: issued.accessToken,
        refresh_token: issued.refreshToken,
        ...(gh.expiresIn ? { expires_in: gh.expiresIn, refresh_token_expires_in: 15_897_600 } : {}),
      });
    }

    const mint = url.pathname.match(/^\/app\/installations\/(\d+)\/access_tokens$/);

    if (mint) {
      const installation = installations.get(Number(mint[1]));

      if (!auth?.startsWith("Bearer ey")) return json(401, {});
      if (!installation) return json(404, {});
      if (installation.suspended) return json(403, {});
      if (!body.repositories.every((repo: string) => installation.repos.includes(repo))) return json(422, {});
      const token = `ghs_install${++serial}x`;

      installationTokens.set(token, `${installation.login}/${body.repositories[0]}`.toLowerCase());

      return json(201, { token, expires_at: new Date(Date.now() + 3600_000).toISOString() });
    }

    const revoke = url.pathname.match(/^\/applications\/[^/]+\/(grant|token)$/);

    if (revoke && method === "DELETE") {
      const user = accessTokens.get(body.access_token);
      const scope = revoke[1] as "grant" | "token";

      if (!auth?.startsWith("Basic ")) return json(401, {});
      if (user === undefined) return json(404, {});
      gh.revoked.push({ scope, token: body.access_token });
      if (scope === "grant") gh.endGrant(user);
      else endToken(body.access_token);

      return new Response(null, { status: 204 });
    }

    const token = auth?.replace(/^Bearer /, "") ?? "";
    const repo = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)(\/contents.*)?$/);

    if (repo && token.startsWith("ghs_")) {
      const name = `${repo[1]}/${repo[2]}`.toLowerCase();

      if (installationTokens.get(token) !== name) return json(404, {});
      if (repo[3]) return json(200, [{ path: `SECRET-OF-${name}`, type: "file", size: 1 }]);

      return json(200, {
        full_name: name,
        default_branch: "main",
        private: true,
        description: `SECRET-OF-${name}`,
      });
    }

    const user = users.get(accessTokens.get(token) ?? -1);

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
                  account: {
                    id: installation.accountId ?? fakeAccountId(installation.login),
                    login: installation.login,
                    type: installation.type,
                  },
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

      return installation
        ? json(200, { total_count: reposOf(installation, user).length })
        : json(404, {});
    }
    if (repo && gh.renamed.has(`${repo[1]}/${repo[2]}`.toLowerCase())) {
      if (init.redirect !== "manual") throw new TypeError("redirect");

      return new Response(null, {
        status: 301,
        headers: { location: "https://api.github.com/repositories/1" },
      });
    }
    if (repo) {
      return user.canRead.includes(`${repo[1]}/${repo[2]}`.toLowerCase())
        ? json(200, { full_name: `${repo[1]}/${repo[2]}` })
        : json(404, {});
    }

    return json(404, {});
  }

  return gh;
}

/**
 * The database functions' rules in memory. `tests/helpers/github-store-contract.ts` runs the same
 * suite against this and against real Postgres, so the two can't drift apart.
 */
export function memoryStore() {
  const rows = new Map<string, GithubStoredConnection>();
  const links = new Map<string, Map<number, GithubInstallationLink>>();
  const guards = new Map<string, GithubGuard>();
  const revocations = new Map<number, { serial: number; running: number }>();
  const linksFor = (owner: string) => {
    if (!links.has(owner)) links.set(owner, new Map());

    return links.get(owner)!;
  };
  const guardFor = (owner: string) => {
    if (!guards.has(owner)) guards.set(owner, { revision: 0, epoch: 0, unlinks: 0, githubUserId: null });

    return guards.get(owner)!;
  };
  const replaceLinks = (owner: string, next: GithubInstallationLink[]) =>
    void links.set(owner, new Map(next.map((link) => [link.installationId, structuredClone(link)])));
  const appRow = (owner: string) => {
    const row = rows.get(owner);

    return row?.kind === "app" ? row.authorization : null;
  };
  const inUse = (githubUserId: number) =>
    [...rows.keys()].some((owner) => appRow(owner)?.githubUserId === githubUserId);
  const claim = (githubUserId: number) => {
    if (inUse(githubUserId)) return true;
    const { serial, running } = revocations.get(githubUserId) ?? { serial: 0, running: 0 };

    revocations.set(githubUserId, { serial: serial + 1, running: running + 1 });

    return false;
  };
  const discarded = (auth: GithubAppAuthorization): GithubDiscardedTokens => ({
    githubUserId: auth.githubUserId,
    tokens: structuredClone(auth.tokens),
    shared: claim(auth.githubUserId),
  });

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
    async guard(owner) {
      return { ...guardFor(owner) };
    },
    async load(owner) {
      return structuredClone(rows.get(owner) ?? null);
    },
    async listLinks(owner) {
      return structuredClone([...linksFor(owner).values()]);
    },
    async commitLinks(owner, expected, next, options) {
      const guard = guardFor(owner);
      const auth = appRow(owner);

      if (guard.revision !== expected.revision || auth?.connectionId !== expected.connectionId) return false;
      replaceLinks(owner, next);
      if (options?.clearPendingOrgRequest) auth.pendingOrgRequestAt = null;
      guard.revision++;

      return true;
    },
    async commitSignIn(owner, expected, value, next, options) {
      const guard = guardFor(owner);

      if (guard.epoch !== expected.epoch) return { result: "superseded", shared: claim(value.githubUserId) };
      const { serial, running } = revocations.get(value.githubUserId) ?? { serial: 0, running: 0 };

      if (guard.revision !== expected.revision || running || serial !== expected.revocations) {
        return { result: "conflict" };
      }
      const prior = appRow(owner);
      const same = prior?.githubUserId === value.githubUserId;
      const authorization: GithubAppAuthorization = {
        owner,
        ...structuredClone(value),
        connectionId: randomUUID(),
        generation: 0,
        pendingOrgRequestAt:
          prior && same && !options?.clearPendingOrgRequest ? prior.pendingOrgRequestAt : null,
      };

      rows.set(owner, { kind: "app", authorization });
      replaceLinks(owner, next);
      guard.revision++;
      guard.githubUserId = value.githubUserId;

      return {
        result: "ok",
        authorization: structuredClone(authorization),
        replaced: prior ? discarded(prior) : null,
      };
    },
    async rotateTokens(owner, expected, tokens) {
      const auth = appRow(owner);

      if (auth?.connectionId !== expected.connectionId || auth.generation !== expected.generation) return null;
      Object.assign(auth, { tokens: structuredClone(tokens), generation: expected.generation + 1 });

      return structuredClone(auth);
    },
    async setPendingOrgRequest(owner, at) {
      const auth = appRow(owner);

      if (auth) auth.pendingOrgRequestAt = at;
    },
    async unlink(owner, installationId) {
      const link = linksFor(owner).get(installationId);

      if (!link) return false;
      link.status = "unlinked";
      guardFor(owner).revision++;
      guardFor(owner).unlinks++;

      return true;
    },
    async disconnectAll(owner) {
      const guard = guardFor(owner);
      const prior = rows.get(owner);

      rows.delete(owner);
      links.delete(owner);
      Object.assign(guard, {
        revision: guard.revision + 1,
        epoch: guard.epoch + 1,
        githubUserId: null,
      });
      if (!prior) return null;

      return prior.kind === "pat" ? { kind: "pat" } : { kind: "app", ...discarded(prior.authorization) };
    },
    async dropConnection(owner, expected) {
      const auth = appRow(owner);

      if (auth?.connectionId !== expected.connectionId || auth.generation !== expected.generation) return false;
      rows.delete(owner);
      guardFor(owner).revision++;

      return true;
    },
    async setStatusForInstallation(installationId, status, only) {
      for (const [owner, map] of links) {
        const link = map.get(installationId);

        if (!link || !only.includes(link.status)) continue;
        link.status = status;
        guardFor(owner).revision++;
      }
    },
    async setRepoCountForInstallation(installationId, repoSelection, repoCount) {
      for (const [owner, map] of links) {
        const link = map.get(installationId);

        if (!link) continue;
        Object.assign(link, { repoSelection, repoCount });
        guardFor(owner).revision++;
      }
    },
    async revocation(githubUserId) {
      const { serial, running } = revocations.get(githubUserId) ?? { serial: 0, running: 0 };

      return { serial, running: running > 0 };
    },
    async claimRevocation(githubUserId) {
      return claim(githubUserId);
    },
    async endRevocation(githubUserId) {
      const entry = revocations.get(githubUserId);

      if (entry) entry.running = Math.max(entry.running - 1, 0);
    },
    async ownersForGithubUser(githubUserId) {
      return [...rows.keys()].filter((owner) => appRow(owner)?.githubUserId === githubUserId);
    },
  };

  return store;
}

export function serviceDeps(
  gh: ReturnType<typeof fakeGithub>,
  store: GithubConnectionStore,
  now?: () => number
): GithubAppServiceDeps {
  return {
    config: testAppConfig(),
    store,
    fetch: gh.fetch,
    // Yields to other work, so races still interleave, without the real wait.
    sleep: () => new Promise((resolve) => setTimeout(resolve, 0)),
    ...(now ? { now } : {}),
  };
}
