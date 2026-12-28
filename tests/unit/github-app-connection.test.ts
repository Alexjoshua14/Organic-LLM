import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";

import { createHmac } from "node:crypto";

import {
  ALICE,
  BOB,
  fakeGithub,
  memoryStore,
  serviceDeps,
  testAppConfig,
} from "@/tests/helpers/github-app-fakes";
import { createGithubAppHandlers } from "@/lib/api/github-app-handlers";
import {
  connectionFromRow,
  openGithubConnection,
  openGithubTokens,
  sealGithubConnection,
  sealGithubTokens,
} from "@/lib/connectors/github-connection-store";
import { githubAppConfig, githubAppMissingEnv } from "@/lib/github/app/config";
import {
  createGithubConnectState,
  GITHUB_CONNECT_COOKIE,
  openGithubConnectState,
  sealGithubConnectState,
} from "@/lib/github/app/connect-state";
import { buildGithubAppManifest, githubAppEnvBlock } from "@/lib/github/app/manifest";
import {
  activeAuthorization,
  assertNoGithubSecrets,
  clearGithubInstallationTokenCache,
  completeGithubAuthorization,
  disconnectGithub,
  githubConnectionStatus,
  resolveGithubRepoAccess,
} from "@/lib/github/app/service";
import { applyGithubWebhook, verifyGithubWebhookSignature } from "@/lib/github/app/webhook";
import { githubMainChatAccess } from "@/lib/github/access";
import { GITHUB_LEGACY_TTL_MS } from "@/lib/github/connection";
import { loadGithubReadSettings } from "@/lib/github/policy";
import { executeGithubRepoOverview, type GithubExecuteDeps } from "@/lib/llm/github/execute";

const CALLBACK = "https://app.example.test/api/profile/connectors/github/callback";
const VERIFIER = "v".repeat(48);
const legacyRecord = {
  token: "github_pat_" + "x".repeat(46),
  repos: ["acme/book"],
  login: "reader",
  verifiedAt: "2026-10-01T00:00:00.000Z",
};

let originalSecret: string | undefined;

beforeAll(() => {
  originalSecret = process.env.ORGANIC_LLM_ROOT_SECRET;
  process.env.ORGANIC_LLM_ROOT_SECRET = "test-root-secret";
});

afterAll(() => {
  if (originalSecret === undefined) delete process.env.ORGANIC_LLM_ROOT_SECRET;
  else process.env.ORGANIC_LLM_ROOT_SECRET = originalSecret;
});

beforeEach(() => clearGithubInstallationTokenCache());

/** Alice (GitHub user 7) has the App on her own account and on an organization. */
function world() {
  const gh = fakeGithub();
  const store = memoryStore();

  gh.installations.set(11, { id: 11, login: "alice-gh", type: "User", repos: ["notes", "site"] });
  gh.installations.set(22, {
    id: 22,
    login: "Coalescence-Labs",
    type: "Organization",
    repos: ["organic"],
  });
  // Someone else's installation, never Alice's.
  gh.installations.set(999, { id: 999, login: "mallory-co", type: "Organization", repos: ["vault"] });
  gh.users.set(7, {
    id: 7,
    login: "alice-gh",
    installations: [11, 22],
    canRead: ["alice-gh/notes", "alice-gh/site", "coalescence-labs/organic"],
  });
  gh.users.set(9, { id: 9, login: "mallory", installations: [999], canRead: ["mallory-co/vault"] });

  return { gh, store, deps: serviceDeps(gh, store) };
}

async function connect(w: ReturnType<typeof world>, owner = ALICE, userId = 7, relink?: number) {
  const { epoch, unlinks } = await w.store.guard(owner);

  return completeGithubAuthorization(w.deps, owner, {
    code: w.gh.code(userId),
    redirectUri: CALLBACK,
    verifier: VERIFIER,
    epoch,
    relink: relink ? { installationId: relink, unlinks } : undefined,
  });
}

function handlers(w: ReturnType<typeof world>, owner = ALICE) {
  const jar = new Map<string, string>();
  const routes = createGithubAppHandlers({
    actor: async () => ({ owner }),
    service: () => w.deps,
    store: w.store,
    limit: async () => ({ success: true }),
    cookies: async () => ({
      get: (name) => jar.get(name),
      set: (name, value) => void jar.set(name, value),
      delete: (name) => void jar.delete(name),
    }),
    callbackUrl: () => CALLBACK,
    settingsUrl: (result) => `/settings?tab=connectors&github=${result}`,
  });

  return { jar, routes };
}

const get = (path: string) => new Request("https://app.example.test" + path);
const callbackWith = (query: string) => get(`/api/profile/connectors/github/callback?${query}`);
const post = (body: unknown = {}, headers: Record<string, string> = {}) =>
  new Request("https://app.example.test/api/profile/connectors/github/connect", {
    method: "POST",
    headers: { host: "app.example.test", origin: "https://app.example.test", ...headers },
    body: JSON.stringify(body),
  });
/** The GitHub page a connect answer opens. */
const opened = async (res: Response) => new URL(((await res.json()) as { url: string }).url);

describe("GitHub App: encryption at rest", () => {
  test("user tokens are sealed per owner and never stored as plaintext", () => {
    const tokens = {
      accessToken: "ghu_secretaccess",
      refreshToken: "ghr_secretrefresh",
      expiresAt: 1,
      refreshExpiresAt: 2,
    };
    const sealed = sealGithubTokens(ALICE, tokens);

    expect(sealed).toStartWith("enc:");
    expect(sealed).not.toContain("secret");
    expect(openGithubTokens(ALICE, sealed)).toEqual(tokens);
    expect(() => openGithubTokens(BOB, sealed)).toThrow();
    expect(() => openGithubTokens(ALICE, "plain:" + JSON.stringify(tokens))).toThrow();
    expect(() =>
      sealGithubTokens(ALICE, tokens, () => {
        throw new Error("No encryption");
      })
    ).toThrow();
    // A legacy token ciphertext can't be opened as App tokens, or the reverse.
    expect(() => openGithubTokens(ALICE, sealGithubConnection(ALICE, legacyRecord))).toThrow();
    expect(() => openGithubConnection(ALICE, sealed)).toThrow();
  });

  test("the connect state cookie is sealed, bound to owner, state and stage, and expires", () => {
    const state = createGithubConnectState(ALICE, "authorize", CALLBACK, {
      epoch: 3,
      unlinks: 1,
      now: 1_000_000,
    });
    const cookie = sealGithubConnectState(state);

    expect(cookie).toStartWith("enc:");
    expect(cookie).not.toContain(state.verifier);
    expect(openGithubConnectState(cookie, ALICE, state.state, "authorize", 1_000_000)).toEqual(state);
    expect(openGithubConnectState(cookie, BOB, state.state, "authorize", 1_000_000)).toBeNull();
    expect(openGithubConnectState(cookie, ALICE, "x".repeat(43), "authorize", 1_000_000)).toBeNull();
    expect(openGithubConnectState(cookie, ALICE, state.state, "install", 1_000_000)).toBeNull();
    expect(openGithubConnectState(cookie, ALICE, state.state, "authorize", 1_000_000 + 601_000)).toBeNull();
    expect(openGithubConnectState(cookie, ALICE, null, "authorize", 1_000_000)).toBeNull();
    // Only a return that grants nothing may omit the state, and a wrong one still fails.
    const lenient = { allowMissingState: true };

    expect(openGithubConnectState(cookie, ALICE, null, "authorize", 1_000_000, lenient)).toEqual(state);
    expect(openGithubConnectState(cookie, ALICE, "", "authorize", 1_000_000, lenient)).toBeNull();
    expect(openGithubConnectState(cookie, BOB, null, "authorize", 1_000_000, lenient)).toBeNull();
    expect(openGithubConnectState("plain:" + JSON.stringify(state), ALICE, state.state, "authorize")).toBeNull();
  });
});

describe("GitHub App: migration from token connections", () => {
  test("a saved token shows Reconnect, is purged after 14 days and replaced on reconnect", async () => {
    const w = world();
    const ciphertext = sealGithubConnection(ALICE, legacyRecord);
    const row = {
      owner_id: ALICE,
      ciphertext,
      kind: "pat" as const,
      github_user_id: null,
      login: null,
      connection_id: null,
      generation: 0,
      pending_org_request_at: null,
    };
    const created = Date.parse("2026-12-15T00:00:00Z");

    expect(connectionFromRow({ ...row, created_at: new Date(created).toISOString() }, created)?.kind).toBe(
      "pat"
    );
    expect(
      connectionFromRow({ ...row, created_at: new Date(created).toISOString() }, created + GITHUB_LEGACY_TTL_MS + 1)
    ).toBeNull();

    w.store.putLegacy(ALICE, legacyRecord);
    expect(await githubConnectionStatus(w.deps, ALICE)).toMatchObject({
      state: "reconnect",
      legacy: true,
      login: "reader",
    });

    await connect(w);
    const status = await githubConnectionStatus(w.deps, ALICE);

    expect(status.state).toBe("connected");
    expect(status.legacy).toBe(false);
    expect((await w.store.load(ALICE))?.kind).toBe("app");
  });

  test("disconnecting a legacy token deletes it and says it can't be revoked from here", async () => {
    const w = world();

    w.store.putLegacy(ALICE, legacyRecord);
    expect(await disconnectGithub(w.deps, ALICE)).toEqual({ ok: true, revocation: "legacy" });
    expect(await w.store.load(ALICE)).toBeNull();
    expect(w.gh.revoked).toEqual([]);
  });
});

describe("GitHub App: sign in, don't install", () => {
  test("connect links every installation the user can reach, without the install page", async () => {
    const w = world();
    const { jar, routes } = handlers(w);
    const location = await opened(await routes.connect(post()));

    expect(location.origin + location.pathname).toBe("https://github.com/login/oauth/authorize");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(jar.get(GITHUB_CONNECT_COOKIE)).toStartWith("enc:");

    // Use the real verifier from the sealed cookie, as GitHub would check it.
    const done = await routes.callback(
      get(`/api/profile/connectors/github/callback?code=${w.gh.code(7)}&state=${location.searchParams.get("state")}`)
    );

    expect(done.headers.get("location")).toContain("github=connected");
    expect(jar.has(GITHUB_CONNECT_COOKIE)).toBe(false);
    const status = await githubConnectionStatus(w.deps, ALICE);

    expect(status.accounts.map((a) => [a.login, a.status, a.repoCount])).toEqual([
      ["alice-gh", "active", 2],
      ["Coalescence-Labs", "active", 1],
    ]);
    expect(status.accounts[1].manageUrl).toBe(
      "https://github.com/organizations/Coalescence-Labs/settings/installations/22"
    );
    assertNoGithubSecrets(status);
  });

  test("installed but unlinked heals on connect even when the setup callback never fired", async () => {
    const w = world();

    // The App was installed on GitHub earlier; Organic never heard about it.
    expect(await w.store.listLinks(ALICE)).toEqual([]);
    const result = await connect(w);

    expect(result.needsInstall).toBe(false);
    expect(result.links.filter((l) => l.status === "active").map((l) => l.installationId)).toEqual([11, 22]);
  });

  test("a user with no installation is sent to the install screen after signing in", async () => {
    const w = world();

    w.gh.users.get(7)!.installations = [];
    const { jar, routes } = handlers(w);
    const state = (await opened(await routes.connect(post()))).searchParams.get("state");
    const done = await routes.callback(
      get(`/api/profile/connectors/github/callback?code=${w.gh.code(7)}&state=${state}`)
    );

    expect(done.headers.get("location")).toStartWith(
      "https://github.com/apps/organic-test/installations/new?state="
    );
    expect(jar.get(GITHUB_CONNECT_COOKIE)).toStartWith("enc:");
  });

  test("a forged installation_id is never linked, and a link from outside starts nothing", async () => {
    const w = world();
    const { jar, routes } = handlers(w);

    for (const query of [
      "installation_id=999&setup_action=install",
      "installation_id=999&setup_action=update&state=forged",
      "installation_id=999",
    ]) {
      const res = await routes.callback(callbackWith(query));

      expect(res.headers.get("location")).toContain("github=returned");
    }
    expect(jar.size).toBe(0);
    expect(w.gh.calls).toEqual([]);
    expect(await w.store.listLinks(ALICE)).toEqual([]);
    // Even inside an install Organic started, an id GitHub doesn't list for this user links nothing.
    const result = await connect(w, ALICE, 7, 999);

    expect(result.links.map((l) => l.installationId)).not.toContain(999);
  });

  test("a code without a matching sealed state is refused", async () => {
    const w = world();
    const { routes } = handlers(w);

    await routes.connect(post());
    const res = await routes.callback(
      get(`/api/profile/connectors/github/callback?code=${w.gh.code(7)}&state=forged`)
    );

    expect(res.headers.get("location")).toContain("github=error");
    expect(await w.store.load(ALICE)).toBeNull();
  });

  test("Add organization opens GitHub's install screen", async () => {
    const w = world();
    const { routes } = handlers(w);
    const url = await opened(await routes.connect(post({ intent: "add-org" })));

    expect(url.href).toStartWith(
      "https://github.com/apps/organic-test/installations/new?state="
    );
  });
});

describe("GitHub App: organizations", () => {
  test("an org row waits for approval until the installation appears", async () => {
    const w = world();

    w.gh.users.get(7)!.installations = [11];
    await connect(w);
    const { routes } = handlers(w);

    // Without the cookie from Add organization, a link to this address marks nothing.
    await routes.callback(callbackWith("setup_action=request"));
    expect((await githubConnectionStatus(w.deps, ALICE)).pendingOrgRequest).toBe(false);

    await routes.connect(post({ intent: "add-org" }));
    const res = await routes.callback(callbackWith("setup_action=request"));

    expect(res.headers.get("location")).toContain("github=pending");
    expect((await githubConnectionStatus(w.deps, ALICE)).pendingOrgRequest).toBe(true);
    // Still waiting: nothing new on GitHub yet.
    expect((await githubConnectionStatus(w.deps, ALICE)).pendingOrgRequest).toBe(true);

    w.gh.users.get(7)!.installations = [11, 22];
    const approved = await githubConnectionStatus(w.deps, ALICE);

    expect(approved.pendingOrgRequest).toBe(false);
    expect(approved.accounts.map((a) => a.login)).toEqual(["alice-gh", "Coalescence-Labs"]);
  });

  test("each read mints a one-repo, read-only token from the installation that owns it", async () => {
    const w = world();

    await connect(w);
    const personal = await resolveGithubRepoAccess(w.deps, ALICE, "alice-gh", "notes");
    const org = await resolveGithubRepoAccess(w.deps, ALICE, "coalescence-labs", "organic");

    expect(personal?.installationId).toBe(11);
    expect(org?.installationId).toBe(22);
    expect(personal?.token).toStartWith("ghs_");
    expect(personal?.token).not.toBe(org?.token);

    const mints = w.gh.mints();

    expect(mints.map((m) => [m.url, m.body])).toEqual([
      [
        "/app/installations/11/access_tokens",
        {
          repositories: ["notes"],
          permissions: {
            contents: "read",
            metadata: "read",
            pull_requests: "read",
            checks: "read",
            statuses: "read",
          },
        },
      ],
      ["/app/installations/22/access_tokens", expect.objectContaining({ repositories: ["organic"] })],
    ]);
    // Cached for the hour: no second mint, but the user's access is re-checked every read.
    await resolveGithubRepoAccess(w.deps, ALICE, "alice-gh", "notes");
    expect(w.gh.mints()).toHaveLength(2);
    expect(w.gh.calls.filter((c) => c.url === "/repos/alice-gh/notes")).toHaveLength(2);
  });

  test("no token is minted for a repo the user can't see, nor for another account's installation", async () => {
    const w = world();

    await connect(w);
    w.gh.users.get(7)!.canRead = ["alice-gh/notes"];
    await expect(resolveGithubRepoAccess(w.deps, ALICE, "coalescence-labs", "organic")).rejects.toMatchObject({
      code: "not_found",
    });
    expect(await resolveGithubRepoAccess(w.deps, ALICE, "mallory-co", "vault")).toBeNull();
    expect(w.gh.mints()).toHaveLength(0);
  });

  test("Change repos and per-account Disconnect: the unlinked account isn't relinked by the background check", async () => {
    const w = world();

    await connect(w);
    await disconnectGithub(w.deps, ALICE, 22);
    const status = await githubConnectionStatus(w.deps, ALICE);

    expect(status.accounts.map((a) => [a.login, a.status])).toEqual([
      ["alice-gh", "active"],
      ["Coalescence-Labs", "unlinked"],
    ]);
    expect(await resolveGithubRepoAccess(w.deps, ALICE, "coalescence-labs", "organic")).toBeNull();
  });

  test("saving Change repos on GitHub doesn't relink an account the user disconnected", async () => {
    const w = world();

    await connect(w);
    await disconnectGithub(w.deps, ALICE, 22);
    const { routes } = handlers(w);
    // GitHub's Setup URL fires on update, with no state of Organic's.
    const back = await routes.callback(callbackWith("installation_id=22&setup_action=update"));

    expect(back.headers.get("location")).toContain("github=returned");
    await githubConnectionStatus(w.deps, ALICE);
    expect((await w.store.listLinks(ALICE)).find((l) => l.installationId === 22)?.status).toBe(
      "unlinked"
    );
  });

  test("returning from an install Organic started reconnects that account", async () => {
    const w = world();

    await connect(w);
    await disconnectGithub(w.deps, ALICE, 22);
    const { routes } = handlers(w);
    const start = await opened(await routes.connect(post({ intent: "add-org" })));
    const installState = start.searchParams.get("state");
    const restart = await routes.callback(
      get(
        `/api/profile/connectors/github/callback?installation_id=22&setup_action=install&state=${installState}`
      )
    );
    const state = new URL(restart.headers.get("location")!).searchParams.get("state");

    await routes.callback(
      get(`/api/profile/connectors/github/callback?code=${w.gh.code(7)}&state=${state}`)
    );
    expect((await githubConnectionStatus(w.deps, ALICE)).accounts.map((a) => a.status)).toEqual([
      "active",
      "active",
    ]);
  });
});

describe("GitHub App: drift and refresh", () => {
  test("the background check links new installations and marks missing ones removed", async () => {
    const w = world();

    w.gh.users.get(7)!.installations = [11];
    await connect(w);
    w.gh.users.get(7)!.installations = [22];
    const status = await githubConnectionStatus(w.deps, ALICE);

    expect(status.accounts.map((a) => [a.login, a.status])).toEqual([
      ["alice-gh", "removed"],
      ["Coalescence-Labs", "active"],
    ]);
  });

  test("a read that fails with 404 reconciles and stops using a removed installation", async () => {
    const w = world();

    await connect(w);
    w.gh.installations.delete(11);
    w.gh.users.get(7)!.installations = [22];
    w.gh.users.get(7)!.canRead = ["coalescence-labs/organic"];
    expect(await resolveGithubRepoAccess(w.deps, ALICE, "alice-gh", "notes")).toBeNull();
    expect((await w.store.listLinks(ALICE)).find((l) => l.installationId === 11)?.status).toBe("removed");
  });

  test("an expired user token is refreshed and rotated with a compare-and-swap", async () => {
    let clock = Date.parse("2026-12-15T12:00:00Z");
    const w = world();

    w.deps.now = () => clock;
    await connect(w);
    const before = (await w.store.load(ALICE)) as { kind: "app"; authorization: { generation: number; tokens: { accessToken: string } } };

    clock += 9 * 3600_000;
    const status = await githubConnectionStatus(w.deps, ALICE);
    const after = await w.store.load(ALICE);

    expect(status.state).toBe("connected");
    expect(after?.kind === "app" && after.authorization.generation).toBe(before.authorization.generation + 1);
    expect(after?.kind === "app" && after.authorization.tokens.accessToken).not.toBe(
      before.authorization.tokens.accessToken
    );
  });

  test("a refresh that lost the race adopts the successor another instance saved", async () => {
    let clock = Date.parse("2026-12-15T12:00:00Z");
    const w = world();

    w.deps.now = () => clock;
    await connect(w);
    const stale = (await w.store.load(ALICE)) as { kind: "app"; authorization: Parameters<typeof activeAuthorization>[1] };

    clock += 9 * 3600_000;
    const winner = await activeAuthorization(w.deps, stale.authorization);
    // The stale copy's refresh token is spent; it must take the winner's tokens, not fail.
    const loser = await activeAuthorization(w.deps, stale.authorization, true);

    expect(loser.generation).toBe(winner.generation);
    expect(loser.tokens.accessToken).toBe(winner.tokens.accessToken);
  });

  test("Reconnect shows only when the refresh itself fails", async () => {
    const w = world();

    await connect(w);
    const stored = await w.store.load(ALICE);

    // GitHub revoked the access token; the refresh still works, so the user sees nothing.
    w.gh.kill(stored?.kind === "app" ? stored.authorization.tokens.accessToken : "");
    expect((await githubConnectionStatus(w.deps, ALICE)).state).toBe("connected");

    const rotated = await w.store.load(ALICE);

    w.gh.kill(rotated?.kind === "app" ? rotated.authorization.tokens.accessToken : "");
    w.gh.failRefresh = true;
    const status = await githubConnectionStatus(w.deps, ALICE);

    expect(status.state).toBe("reconnect");
    expect(status.accounts).toHaveLength(2);
  });
});

describe("GitHub App: webhooks", () => {
  const sign = (body: string) =>
    "sha256=" + createHmac("sha256", testAppConfig().webhookSecret).update(body).digest("hex");

  test("signatures are verified over the raw body", () => {
    const body = JSON.stringify({ action: "deleted" });

    expect(verifyGithubWebhookSignature(testAppConfig().webhookSecret, body, sign(body))).toBe(true);
    expect(verifyGithubWebhookSignature(testAppConfig().webhookSecret, body + " ", sign(body))).toBe(false);
    expect(verifyGithubWebhookSignature(testAppConfig().webhookSecret, body, null)).toBe(false);
    expect(verifyGithubWebhookSignature("", body, sign(body))).toBe(false);
  });

  test("an installation deleted on GitHub shows as removed without a refresh", async () => {
    const w = world();

    await connect(w);
    await connect(w, BOB, 7);
    expect(
      await applyGithubWebhook(w.deps, "installation", { action: "deleted", installation: { id: 22 } })
    ).toBe("applied");
    for (const owner of [ALICE, BOB]) {
      expect((await w.store.listLinks(owner)).find((l) => l.installationId === 22)?.status).toBe("removed");
    }
  });

  test("a created installation links for its sender; a revoked authorization asks to reconnect", async () => {
    const w = world();

    w.gh.users.get(7)!.installations = [11];
    await connect(w);
    w.gh.users.get(7)!.installations = [11, 22];
    await applyGithubWebhook(w.deps, "installation", {
      action: "created",
      // The payload is only a hint: what gets linked is what GitHub lists for the sender.
      installation: { id: 999, account: { login: "mallory-co", type: "Organization" } },
      sender: { id: 7 },
    });
    expect((await w.store.listLinks(ALICE)).map((l) => [l.installationId, l.status, l.repoCount])).toEqual([
      [11, "active", 2],
      [22, "active", 1],
    ]);

    w.gh.endGrant(7);
    await applyGithubWebhook(w.deps, "github_app_authorization", { action: "revoked", sender: { id: 7 } });
    const status = await githubConnectionStatus(w.deps, ALICE);

    expect(status.state).toBe("reconnect");
  });
});

describe("GitHub App: disconnect", () => {
  test("Disconnect all deletes local state, then revokes the grant on GitHub", async () => {
    const w = world();

    await connect(w);
    const stored = await w.store.load(ALICE);
    const token = stored?.kind === "app" ? stored.authorization.tokens.accessToken : "";

    expect(await disconnectGithub(w.deps, ALICE)).toEqual({ ok: true, revocation: "revoked" });
    expect(w.gh.revoked).toEqual([{ scope: "grant", token }]);
    const revoke = w.gh.calls.find((c) => c.method === "DELETE")!;

    expect(revoke.url).toBe("/applications/Iv1.testclient/grant");
    expect(revoke.auth).toStartWith("Basic ");
    expect(await w.store.load(ALICE)).toBeNull();
    expect(await w.store.listLinks(ALICE)).toEqual([]);
    // Installations stay on GitHub, so the next Connect relinks without reinstalling.
    expect(w.gh.installations.has(11)).toBe(true);
    expect((await connect(w)).needsInstall).toBe(false);
  });

  test("connect and disconnect are same-origin POST only", async () => {
    const w = world();
    const { routes } = handlers(w);

    await connect(w);
    for (const route of [routes.disconnect, routes.connect]) {
      expect((await route(post({}, { origin: "https://evil.example" }))).status).toBe(403);
      expect((await route(post({}, { "sec-fetch-site": "cross-site" }))).status).toBe(403);
      expect((await route(get("/api/profile/connectors/github/connect"))).status).toBe(403);
    }
    // A malformed id is refused, never read as "everything".
    for (const installationId of [null, "22", -1, 1.5]) {
      expect((await routes.disconnect(post({ installationId }))).status).toBe(400);
    }
    expect((await routes.disconnect(post([]))).status).toBe(400);
    expect(await w.store.load(ALICE)).not.toBeNull();
    expect((await routes.disconnect(post())).status).toBe(200);
    expect(await w.store.load(ALICE)).toBeNull();
  });
});

describe("GitHub App: main chat and tools", () => {
  test("every connected user gets the tools; the deployment token stays admin-only", async () => {
    const settings = () => loadGithubReadSettings({ GITHUB_READ_ALLOWLIST: "acme/book", GITHUB_READ_TOKEN: "t" } as unknown as NodeJS.ProcessEnv);
    const base = { loadSettings: settings, loadConnection: async () => null, loadUsername: async () => "someone" };

    expect(
      await githubMainChatAccess(ALICE, {
        ...base,
        loadAppAccounts: async () => ({ login: "alice-gh", accounts: ["alice-gh", "Coalescence-Labs"] }),
        isAdmin: async () => false,
      })
    ).toEqual({ username: "alice-gh", repos: [], accounts: ["alice-gh", "Coalescence-Labs"] });
    expect(
      await githubMainChatAccess(ALICE, { ...base, loadAppAccounts: async () => null, isAdmin: async () => false })
    ).toBeNull();
    expect(
      await githubMainChatAccess(ALICE, { ...base, loadAppAccounts: async () => null, isAdmin: async () => true })
    ).toEqual({ username: "someone", repos: ["acme/book"] });
  });

  test("tool reads use the minted token, and a broken connection never falls back to the deployment token", async () => {
    const w = world();

    await connect(w);
    const used: (string | null)[] = [];
    const deps: GithubExecuteDeps = {
      userId: ALICE,
      loadSettings: () => loadGithubReadSettings({ GITHUB_READ_ALLOWLIST: "alice-gh/notes", GITHUB_READ_TOKEN: "deploy" } as unknown as NodeJS.ProcessEnv),
      resolveAppAccess: (profile, owner, repo) => resolveGithubRepoAccess(w.deps, profile, owner, repo),
      canUseDeploymentToken: async () => true,
      checkRateLimit: async () => ({ success: true }),
      createClient: (token) => {
        used.push(token);

        return {
          repo: async () => ({ fullName: "alice-gh/notes", description: null, defaultBranch: "main", private: true, htmlUrl: "", language: null, pushedAt: null }),
          rootEntries: async () => [],
        } as unknown as ReturnType<GithubExecuteDeps["createClient"]>;
      },
      evaluate: async () => ({}) as never,
      distill: async () => ({}) as never,
    };

    expect((await executeGithubRepoOverview({ owner: "alice-gh", repo: "notes" }, deps)).ok).toBe(true);
    expect(used[0]).toStartWith("ghs_");

    const stored = await w.store.load(ALICE);

    w.gh.kill(stored?.kind === "app" ? stored.authorization.tokens.accessToken : "");
    w.gh.failRefresh = true;
    const failed = await executeGithubRepoOverview({ owner: "alice-gh", repo: "notes" }, deps);

    expect(failed).toMatchObject({ ok: false, code: "github_error" });
    expect(used).not.toContain("deploy");

    // GitHub unreachable: still no fallback.
    const w2 = world();

    await connect(w2);
    clearGithubInstallationTokenCache();
    const down = await executeGithubRepoOverview(
      { owner: "alice-gh", repo: "notes" },
      {
        ...deps,
        resolveAppAccess: (profile, owner, repo) =>
          resolveGithubRepoAccess(
            {
              ...w2.deps,
              fetch: async () => {
                throw new TypeError("fetch failed");
              },
            },
            profile,
            owner,
            repo
          ),
      }
    );

    expect(down).toMatchObject({ ok: false, code: "github_error" });
    expect(used).not.toContain("deploy");
  });

  test("before the migration is applied, admins keep the deployment path and others get nothing", async () => {
    const missingTable = async () => {
      throw new Error('relation "github_installation_links" does not exist');
    };
    const settings = () => loadGithubReadSettings({ GITHUB_READ_ALLOWLIST: "acme/book", GITHUB_READ_TOKEN: "deploy" } as unknown as NodeJS.ProcessEnv);
    const access = { loadSettings: settings, loadAppAccounts: missingTable, loadConnection: missingTable, loadUsername: async () => "admin-gh" };

    expect(await githubMainChatAccess(ALICE, { ...access, isAdmin: async () => true })).toEqual({
      username: "admin-gh",
      repos: ["acme/book"],
    });
    expect(await githubMainChatAccess(ALICE, { ...access, isAdmin: async () => false })).toBeNull();

    const used: (string | null)[] = [];
    const deps = (admin: boolean): GithubExecuteDeps => ({
      userId: ALICE,
      loadSettings: settings,
      resolveAppAccess: missingTable,
      loadConnection: missingTable,
      canUseDeploymentToken: async () => admin,
      checkRateLimit: async () => ({ success: true }),
      createClient: (token) => {
        used.push(token);

        return {
          repo: async () => ({ fullName: "acme/book", description: null, defaultBranch: "main", private: false, htmlUrl: "", language: null, pushedAt: null }),
          rootEntries: async () => [],
        } as unknown as ReturnType<GithubExecuteDeps["createClient"]>;
      },
      evaluate: async () => ({}) as never,
      distill: async () => ({}) as never,
    });

    expect((await executeGithubRepoOverview({ owner: "acme", repo: "book" }, deps(true))).ok).toBe(true);
    expect(await executeGithubRepoOverview({ owner: "acme", repo: "book" }, deps(false))).toMatchObject({
      ok: false,
      code: "not_allowlisted",
    });
    expect(used).toEqual(["deploy"]);
  });
});

describe("GitHub App: read errors and lazy reconcile", () => {
  /** Tool deps where the deployment token is allowlisted for `allow` and the caller is an admin. */
  function toolDeps(
    resolve: GithubExecuteDeps["resolveAppAccess"],
    allow: string,
    used: (string | null)[]
  ): GithubExecuteDeps {
    return {
      userId: ALICE,
      loadSettings: () =>
        loadGithubReadSettings({ GITHUB_READ_ALLOWLIST: allow, GITHUB_READ_TOKEN: "deploy" } as unknown as NodeJS.ProcessEnv),
      resolveAppAccess: resolve,
      canUseDeploymentToken: async () => true,
      checkRateLimit: async () => ({ success: true }),
      createClient: (token) => {
        used.push(token);

        return {
          repo: async () => ({ fullName: allow, description: null, defaultBranch: "main", private: false, htmlUrl: "", language: null, pushedAt: null }),
          rootEntries: async () => [],
        } as unknown as ReturnType<GithubExecuteDeps["createClient"]>;
      },
      evaluate: async () => ({}) as never,
      distill: async () => ({}) as never,
    };
  }
  const listCalls = (w: ReturnType<typeof world>) =>
    w.gh.calls.filter((c) => c.url.startsWith("/user/installations?")).length;
  const countCalls = (w: ReturnType<typeof world>) =>
    w.gh.calls.filter((c) => /^\/user\/installations\/\d+\/repositories/.test(c.url)).length;

  test("a repo not selected for a working installation says so, without a reconcile or fallback", async () => {
    const w = world();

    await connect(w);
    // Public, so the user can see it, but not chosen for the App on GitHub.
    w.gh.users.get(7)!.canRead.push("alice-gh/draft");
    const lists = listCalls(w);

    await expect(resolveGithubRepoAccess(w.deps, ALICE, "alice-gh", "draft")).rejects.toMatchObject({
      code: "not_selected",
    });
    expect(listCalls(w)).toBe(lists);

    const used: (string | null)[] = [];
    const result = await executeGithubRepoOverview(
      { owner: "alice-gh", repo: "draft" },
      toolDeps((p, o, r) => resolveGithubRepoAccess(w.deps, p, o, r), "alice-gh/draft", used)
    );

    expect(result).toMatchObject({ ok: false, code: "not_allowlisted" });
    expect(result.ok === false && result.error).toContain("Change repos");
    expect(result.ok === false && result.error).not.toContain("reconnect");
    expect(used).toEqual([]);
  });

  test("a repo the user can't see reconciles once and doesn't retry the same installation", async () => {
    const w = world();

    await connect(w);
    w.gh.users.get(7)!.canRead = ["alice-gh/notes"];
    await expect(resolveGithubRepoAccess(w.deps, ALICE, "coalescence-labs", "organic")).rejects.toMatchObject({
      code: "not_found",
    });
    expect(w.gh.calls.filter((c) => c.url === "/repos/coalescence-labs/organic")).toHaveLength(1);
  });

  test("an owner with no installation costs one list: no recount, no save, no mint", async () => {
    const w = world();

    await connect(w);
    const before = await w.store.listLinks(ALICE);
    const lists = listCalls(w);
    const counts = countCalls(w);

    expect(await resolveGithubRepoAccess(w.deps, ALICE, "octocat", "hello")).toBeNull();
    expect(listCalls(w)).toBe(lists + 1);
    expect(countCalls(w)).toBe(counts);
    expect(w.gh.mints()).toHaveLength(0);
    expect(await w.store.listLinks(ALICE)).toEqual(before);
  });

  test("an organization installed or reinstalled since the last check is picked up on read", async () => {
    const w = world();

    w.gh.users.get(7)!.installations = [11];
    await connect(w);
    w.gh.users.get(7)!.installations = [11, 22];
    expect((await resolveGithubRepoAccess(w.deps, ALICE, "coalescence-labs", "organic"))?.installationId).toBe(22);

    // Removed, then installed again: the removed link recovers lazily.
    w.gh.users.get(7)!.installations = [11];
    await githubConnectionStatus(w.deps, ALICE);
    expect((await w.store.listLinks(ALICE)).find((l) => l.installationId === 22)?.status).toBe("removed");
    w.gh.users.get(7)!.installations = [11, 22];
    clearGithubInstallationTokenCache();
    expect((await resolveGithubRepoAccess(w.deps, ALICE, "coalescence-labs", "organic"))?.installationId).toBe(22);
    expect((await w.store.listLinks(ALICE)).find((l) => l.installationId === 22)?.status).toBe("active");
  });

  test("an unlinked or suspended installation mints nothing (intended: the user or org turned it off)", async () => {
    const w = world();

    await connect(w);
    await disconnectGithub(w.deps, ALICE, 22);
    expect(await resolveGithubRepoAccess(w.deps, ALICE, "coalescence-labs", "organic")).toBeNull();

    w.gh.installations.get(11)!.suspended = true;
    await githubConnectionStatus(w.deps, ALICE);
    await expect(resolveGithubRepoAccess(w.deps, ALICE, "alice-gh", "notes")).rejects.toMatchObject({
      code: "suspended",
    });
    expect(w.gh.mints()).toHaveLength(0);
  });

  test("GitHub down on a read for an unlinked owner: unavailable, never the deployment token", async () => {
    const w = world();

    await connect(w);
    const down = { ...w.deps, fetch: async () => { throw new TypeError("fetch failed"); } };
    const used: (string | null)[] = [];

    await expect(resolveGithubRepoAccess(down, ALICE, "acme", "book")).rejects.toMatchObject({
      code: "unavailable",
    });
    const result = await executeGithubRepoOverview(
      { owner: "acme", repo: "book" },
      toolDeps((p, o, r) => resolveGithubRepoAccess(down, p, o, r), "acme/book", used)
    );

    expect(result).toMatchObject({ ok: false, code: "github_error" });
    expect(used).toEqual([]);
  });

  test("a grant revoked on GitHub asks to reconnect instead of falling back", async () => {
    const w = world();

    await connect(w);
    w.gh.endGrant(7);
    await applyGithubWebhook(w.deps, "github_app_authorization", { action: "revoked", sender: { id: 7 } });
    await expect(resolveGithubRepoAccess(w.deps, ALICE, "alice-gh", "notes")).rejects.toMatchObject({
      code: "reconnect",
    });
    // Another owner was never part of this connection.
    expect(await resolveGithubRepoAccess(w.deps, ALICE, "acme", "book")).toBeNull();

    const used: (string | null)[] = [];
    const result = await executeGithubRepoOverview(
      { owner: "alice-gh", repo: "notes" },
      toolDeps((p, o, r) => resolveGithubRepoAccess(w.deps, p, o, r), "alice-gh/notes", used)
    );

    expect(result).toMatchObject({ ok: false, code: "github_error" });
    expect(result.ok === false && result.error).toContain("Reconnect");
    expect(used).toEqual([]);
  });

  test("the App's own credentials refused at mint is unavailable, not a user reconnect", async () => {
    const w = world();

    await connect(w);
    const refused = {
      ...w.deps,
      fetch: async (input: string, init?: RequestInit) =>
        input.includes("/access_tokens") ? new Response("{}", { status: 401 }) : w.gh.fetch(input, init),
    };

    await expect(resolveGithubRepoAccess(refused, ALICE, "alice-gh", "notes")).rejects.toMatchObject({
      code: "unavailable",
    });
  });
});

describe("GitHub App: legacy token reads", () => {
  test("a saved token reads only its saved repositories until reconnect", async () => {
    const used: (string | null)[] = [];
    const deps = {
      userId: ALICE,
      loadSettings: () => loadGithubReadSettings({} as unknown as NodeJS.ProcessEnv),
      resolveAppAccess: async () => null,
      loadConnection: async () => legacyRecord,
      checkRateLimit: async () => ({ success: true }),
      createClient: (token: string | null) => {
        used.push(token);

        return {
          repo: async () => ({ fullName: "acme/book", description: null, defaultBranch: "main", private: false, htmlUrl: "", language: null, pushedAt: null }),
          rootEntries: async () => [],
        } as unknown as ReturnType<GithubExecuteDeps["createClient"]>;
      },
      evaluate: async () => ({}) as never,
      distill: async () => ({}) as never,
    } satisfies GithubExecuteDeps;

    expect((await executeGithubRepoOverview({ owner: "acme", repo: "book" }, deps)).ok).toBe(true);
    expect(await executeGithubRepoOverview({ owner: "acme", repo: "other" }, deps)).toMatchObject({
      ok: false,
      code: "not_configured",
    });
    expect(used).toEqual([legacyRecord.token]);
  });
});

describe("GitHub App: configuration and registration", () => {
  test("the App needs all six env vars; names are reported, never values", () => {
    expect(githubAppConfig({})).toBeNull();
    expect(githubAppMissingEnv({})).toEqual([
      "GITHUB_APP_ID",
      "GITHUB_APP_SLUG",
      "GITHUB_APP_CLIENT_ID",
      "GITHUB_APP_CLIENT_SECRET",
      "GITHUB_APP_PRIVATE_KEY",
      "GITHUB_APP_WEBHOOK_SECRET",
    ]);
    const config = testAppConfig();
    const env = {
      GITHUB_APP_ID: config.appId,
      GITHUB_APP_SLUG: config.slug,
      GITHUB_APP_CLIENT_ID: config.clientId,
      GITHUB_APP_CLIENT_SECRET: config.clientSecret,
      GITHUB_APP_PRIVATE_KEY: config.privateKey.replace(/\n/g, "\\n"),
      GITHUB_APP_WEBHOOK_SECRET: config.webhookSecret,
    };

    expect(githubAppConfig(env)).toEqual(config);
    expect(githubAppConfig({ ...env, GITHUB_APP_CLIENT_SECRET: config.privateKey })).toBeNull();
  });

  test("the manifest asks for read-only permissions and this host's URLs, and the env block round-trips", () => {
    const manifest = buildGithubAppManifest({ origin: "https://dev.example.test/", name: "Organic LLM (dev)" });

    expect(manifest.default_permissions).toEqual({
      contents: "read",
      metadata: "read",
      pull_requests: "read",
      checks: "read",
      statuses: "read",
    });
    expect(manifest.callback_urls).toEqual([CALLBACK.replace("app.", "dev.")]);
    expect(manifest.setup_url).toBe(CALLBACK.replace("app.", "dev."));
    expect(manifest.hook_attributes).toEqual({ url: "https://dev.example.test/api/webhooks/github", active: true });
    expect(manifest.public).toBe(true);
    expect(manifest.request_oauth_on_install).toBe(false);

    const config = testAppConfig();
    const block = githubAppEnvBlock({
      id: 4242,
      slug: config.slug,
      name: "x",
      htmlUrl: "",
      clientId: config.clientId,
      clientSecret: config.clientSecret,
      webhookSecret: config.webhookSecret,
      pem: config.privateKey,
    });
    const env = Object.fromEntries(
      block.split("\n").map((line) => {
        const [name, ...rest] = line.split("=");

        return [name, rest.join("=").replace(/^"|"$/g, "")];
      })
    );

    expect(githubAppConfig(env)).toEqual({ ...config, privateKey: config.privateKey.trim() });
  });
});
