import type { GithubAppAuthorization, GithubConnectionStore } from "@/lib/github/app/types";
import type { GithubStoreHarness } from "@/tests/helpers/github-store-contract";

import { beforeEach, describe, expect, test } from "bun:test";

import { createGithubAppHandlers } from "@/lib/api/github-app-handlers";
import { githubMainChatAccess, githubMainChatInstructions } from "@/lib/github/access";
import { GithubAppError } from "@/lib/github/app/api";
import {
  activeAuthorization,
  clearGithubInstallationTokenCache,
  completeGithubAuthorization,
  disconnectGithub,
  githubAppAccounts,
  githubConnectionStatus,
  relinkGithubInstallation,
  resolveGithubRepoAccess,
} from "@/lib/github/app/service";
import { applyGithubWebhook } from "@/lib/github/app/webhook";
import { loadGithubReadSettings } from "@/lib/github/policy";
import { createGithubReadClient } from "@/lib/github/read-client";
import { createGithubReadTools } from "@/lib/llm/github-tools";
import { ALICE, BOB, fakeGithub, serviceDeps, testAppConfig } from "@/tests/helpers/github-app-fakes";

const CALLBACK = "https://app.example.test/api/profile/connectors/github/callback";
const REPO_COUNT = /^\/user\/installations\/\d+\/repositories$/;
const USER_INSTALLATIONS = /^\/user\/installations$/;
const TOKEN_EXCHANGE = /^\/login\/oauth\/access_token$/;

/**
 * What must hold for two people using Organic at once, with work in flight while they disconnect,
 * reconnect and switch accounts. Runs over the in-memory store in the unit suite and over real
 * Postgres in CI, against a fake GitHub that follows GitHub's documented rules.
 */
export function githubLifecycleSuite(name: string, harness: () => GithubStoreHarness) {
  describe(`GitHub connection lifecycle: ${name}`, () => {
    let store: GithubConnectionStore;
    let gh = fakeGithub();
    let clock = 0;
    const deps = () => serviceDeps(gh, store, () => Date.now() + clock);

    /** Alice: her own account (11) and all of acme (22). Bob: his own (33) and acme/shared. */
    beforeEach(async () => {
      store = harness().store;
      await harness().reset();
      gh = fakeGithub();
      clock = 0;
      clearGithubInstallationTokenCache();
      gh.installations.set(11, { id: 11, login: "alice-gh", type: "User", repos: ["diary"] });
      gh.installations.set(22, { id: 22, login: "acme", type: "Organization", repos: ["shared", "payroll"] });
      gh.installations.set(33, { id: 33, login: "bob-gh", type: "User", repos: ["novel"] });
      gh.users.set(7, {
        id: 7,
        login: "alice-gh",
        installations: [11, 22],
        canRead: ["alice-gh/diary", "acme/shared", "acme/payroll"],
      });
      gh.users.set(8, {
        id: 8,
        login: "bob-gh",
        installations: [22, 33],
        canRead: ["bob-gh/novel", "acme/shared"],
      });
      gh.users.set(9, { id: 9, login: "alice-work", installations: [22], canRead: ["acme/shared"] });
    });

    const connect = async (
      owner: string,
      user: number,
      relink?: { installationId: number; unlinks: number },
      using = deps()
    ) =>
      completeGithubAuthorization(using, owner, {
        code: gh.code(user),
        redirectUri: CALLBACK,
        verifier: "v".repeat(48),
        epoch: (await store.guard(owner)).epoch,
        relink,
      });
    const both = async () => {
      await connect(ALICE, 7);
      await connect(BOB, 8);
    };
    const link = async (owner: string, id: number) =>
      (await store.listLinks(owner)).find((entry) => entry.installationId === id)?.status;
    const auth = async (owner: string): Promise<GithubAppAuthorization> => {
      const stored = await store.load(owner);

      if (stored?.kind !== "app") throw new Error("not connected");

      return stored.authorization;
    };
    const status = (owner: string) => githubConnectionStatus(deps(), owner);
    const revokedNotice = (user: number) =>
      applyGithubWebhook(deps(), "github_app_authorization", { action: "revoked", sender: { id: user } });

    const used: (string | null)[] = [];
    /** The real chat tool over the real read client, so what the agent sees is what is checked. */
    const read = async (owner: string, name: string, admin = false) => {
      const [account, repo] = name.split("/");
      const tools = createGithubReadTools({
        sbUserId: owner,
        deps: {
          loadSettings: () =>
            loadGithubReadSettings({
              GITHUB_READ_ALLOWLIST: "*",
              GITHUB_READ_ALLOW_ANY: "1",
              GITHUB_READ_TOKEN: "DEPLOY",
            } as unknown as NodeJS.ProcessEnv),
          loadConnection: async () => null,
          resolveAppAccess: (profile, o, r) => resolveGithubRepoAccess(deps(), profile, o, r),
          canUseDeploymentToken: async () => admin,
          checkRateLimit: async () => ({ success: true }),
          createClient: (token) => {
            used.push(token);

            return createGithubReadClient({ token, fetchImpl: gh.fetch as unknown as typeof fetch });
          },
        },
      });
      const execute = tools.github_repo_overview.execute as unknown as (
        input: { owner: string; repo: string },
        options: unknown
      ) => Promise<{ ok: boolean; description?: string }>;

      return execute({ owner: account, repo }, {});
    };

    /** One browser's cookie jar, shared by whoever signs in to Organic on it. */
    function browser() {
      const jar = new Map<string, string>();
      const as = (owner: string, configured = true) =>
        createGithubAppHandlers({
          actor: async () => ({ owner }),
          service: () => (configured ? deps() : null),
          store,
          limit: async () => ({ success: true }),
          cookies: async () => ({
            get: (key) => jar.get(key),
            set: (key, value) => void jar.set(key, value),
            delete: (key) => void jar.delete(key),
          }),
          callbackUrl: () => CALLBACK,
          settingsUrl: (result) => `/settings?github=${result}`,
        });

      return { jar, as };
    }
    const post = (body: unknown = {}) =>
      new Request("https://app.example.test/x", {
        method: "POST",
        headers: { host: "app.example.test", origin: "https://app.example.test" },
        body: JSON.stringify(body),
      });
    const back = (query: string) => new Request(`${CALLBACK}?${query}`);
    const urlOf = async (res: Response) => new URL(((await res.json()) as { url: string }).url);
    const location = (res: Response) => res.headers.get("location") ?? "";
    const stateIn = (url: string | URL) => new URL(url).searchParams.get("state");

    describe("people stay separate", () => {
      test("each sees only their own accounts and repo counts, in Settings and in chat", async () => {
        await both();
        const [alice, bob] = await Promise.all([status(ALICE), status(BOB)]);
        const seen = (s: typeof alice) => s.accounts.map((a) => [a.login, a.repoCount]).sort();

        expect(seen(alice)).toEqual([["acme", 2], ["alice-gh", 1]]);
        expect(seen(bob)).toEqual([["acme", 1], ["bob-gh", 1]]);
        const access = await githubMainChatAccess(BOB, {
          loadAppAccounts: (profile) => githubAppAccounts(store, profile),
        });

        expect(githubMainChatInstructions(access!)).toContain("bob-gh");
        expect(githubMainChatInstructions(access!)).not.toContain("alice-gh");
      });

      test("Bob can't read Alice's repos, even once her tokens are cached", async () => {
        await both();
        used.length = 0;
        expect((await read(ALICE, "alice-gh/diary")).description).toBe("SECRET-OF-alice-gh/diary");
        expect((await read(ALICE, "acme/payroll")).ok).toBe(true);
        for (const name of ["alice-gh/diary", "acme/payroll"]) {
          const result = await read(BOB, name);

          expect(result.ok).toBe(false);
          expect(JSON.stringify(result)).not.toContain("SECRET");
        }
        expect((await read(BOB, "acme/shared")).ok).toBe(true);
        expect(used).not.toContain("DEPLOY");
      });

      test("40 interleaved reads never cross, and the two never share an installation token", async () => {
        await both();
        const names = ["alice-gh/diary", "acme/shared", "acme/payroll", "bob-gh/novel"];
        const allowed = { [ALICE]: names.slice(0, 3), [BOB]: [names[1], names[3]] };

        await Promise.all(
          Array.from({ length: 40 }, async (_, i) => {
            const owner = i % 2 ? ALICE : BOB;
            const wanted = names[(i >> 1) % 4];
            const result = await read(owner, wanted);

            expect(result.ok).toBe(allowed[owner].includes(wanted));
            if (result.ok) expect(result.description).toBe("SECRET-OF-" + wanted);
          })
        );
        const tokens = await Promise.all(
          [ALICE, BOB].map((owner) => resolveGithubRepoAccess(deps(), owner, "acme", "shared"))
        );

        expect(tokens[0]!.token).not.toBe(tokens[1]!.token);
      });

      test("losing access on GitHub blocks the next read despite a cached token", async () => {
        await both();
        expect((await read(BOB, "acme/shared")).ok).toBe(true);
        gh.users.get(8)!.canRead = ["bob-gh/novel"];
        expect((await read(BOB, "acme/shared")).ok).toBe(false);
        expect((await read(ALICE, "acme/shared")).ok).toBe(true);
      });

      test("on a shared browser, Bob can't finish or reuse a sign-in Alice started", async () => {
        const { as } = browser();
        const started = await urlOf(await as(ALICE).connect(post()));
        const done = await as(BOB).callback(back(`code=${gh.code(7)}&state=${stateIn(started)}`));

        expect(location(done)).toContain("github=error");
        expect(await store.load(BOB)).toBeNull();
        expect(await store.load(ALICE)).toBeNull();
      });

      test("Bob can't disconnect or relink what isn't his; a shared organization is unlinked for him alone", async () => {
        await both();
        const bob = browser().as(BOB);

        expect((await bob.disconnect(post({ installationId: 11 }))).status).toBe(404);
        expect((await bob.connect(post({ intent: "relink", installationId: 11 }))).status).toBe(404);
        expect((await bob.disconnect(post({ installationId: 22, owner: ALICE }))).status).toBe(200);
        expect([await link(ALICE, 11), await link(ALICE, 22), await link(BOB, 22)]).toEqual([
          "active",
          "active",
          "unlinked",
        ]);
        expect((await read(BOB, "acme/shared")).ok).toBe(false);
        expect((await read(ALICE, "acme/shared")).ok).toBe(true);
      });
    });

    describe("a disconnect wins over work already in flight", () => {
      test("a Settings check can't undo disconnecting one account, and answers with it disconnected", async () => {
        await both();
        const held = gh.hold(REPO_COUNT);
        const check = status(ALICE);

        await held.reached;
        await disconnectGithub(deps(), ALICE, 22);
        held.release();
        expect((await check).accounts.find((a) => a.installationId === 22)?.status).toBe("unlinked");
        expect(await link(ALICE, 22)).toBe("unlinked");
      });

      test("an agent read can't undo it either, and the account stays unreadable", async () => {
        await both();
        // A repo that doesn't exist in a linked organization makes the read reconcile.
        const held = gh.hold(REPO_COUNT);
        const job = read(ALICE, "acme/typo", true);

        await held.reached;
        await disconnectGithub(deps(), ALICE, 22);
        held.release();
        expect((await job).ok).toBe(false);
        expect(await link(ALICE, 22)).toBe("unlinked");
        expect((await read(ALICE, "acme/payroll")).ok).toBe(false);
      });

      test("a check leaves nothing behind after Disconnect all", async () => {
        await both();
        const held = gh.hold(REPO_COUNT);
        const check = status(ALICE);

        await held.reached;
        await disconnectGithub(deps(), ALICE);
        held.release();
        expect(await check).toMatchObject({ state: "disconnected", accounts: [], login: null });
        expect(await store.listLinks(ALICE)).toEqual([]);
      });

      test("a sign-in still finishing can't bring back a connection, and its tokens are revoked", async () => {
        await both();
        const { as } = browser();
        const started = await urlOf(await as(ALICE).connect(post()));
        const held = gh.hold(REPO_COUNT);
        const job = as(ALICE).callback(back(`code=${gh.code(7)}&state=${stateIn(started)}`));

        await held.reached;
        await disconnectGithub(deps(), ALICE);
        held.release();
        expect(location(await job)).toContain("github=superseded");
        expect(await store.load(ALICE)).toBeNull();
        expect(await store.listLinks(ALICE)).toEqual([]);
        expect(gh.liveTokens(7)).toBe(0);
      });

      test("neither can one left open on GitHub's page, or an install finished later", async () => {
        await connect(ALICE, 7);
        const signIn = browser();
        const install = browser();
        const page = await urlOf(await signIn.as(ALICE).connect(post()));
        const installPage = await urlOf(await install.as(ALICE).connect(post({ intent: "add-org" })));

        await disconnectGithub(deps(), ALICE);
        const done = await signIn.as(ALICE).callback(back(`code=${gh.code(7)}&state=${stateIn(page)}`));

        expect(location(done)).toContain("github=superseded");
        const again = await install
          .as(ALICE)
          .callback(back(`installation_id=22&setup_action=install&state=${stateIn(installPage)}`));
        const late = await install
          .as(ALICE)
          .callback(back(`code=${gh.code(7)}&state=${stateIn(location(again))}`));

        expect(location(late)).toContain("github=superseded");
        expect(await store.load(ALICE)).toBeNull();
        expect(gh.liveTokens(7)).toBe(0);
        // A new click works.
        expect((await connect(ALICE, 7)).links).toHaveLength(2);
      });

      test("a read that was minting a token returns nothing, and an admin's doesn't fall back", async () => {
        for (const target of [undefined, 11]) {
          await connect(ALICE, 7);
          clearGithubInstallationTokenCache();
          used.length = 0;
          const held = gh.hold(/access_tokens$/);
          const job = read(ALICE, "alice-gh/diary", true);

          await held.reached;
          await disconnectGithub(deps(), ALICE, target);
          held.release();
          expect((await job).ok).toBe(false);
          expect(used).toEqual([]);
        }
      });

      test("a check from the previous GitHub account adds nothing to the new one", async () => {
        await both();
        const held = gh.hold(REPO_COUNT);
        const check = status(ALICE);

        await held.reached;
        await connect(ALICE, 9);
        held.release();
        expect((await check).login).toBe("alice-work");
        expect(await link(ALICE, 11)).toBeUndefined();
        expect((await read(ALICE, "alice-gh/diary")).ok).toBe(false);
      });

      test("a refresh that loses to Disconnect all gives up the tokens it just got", async () => {
        await connect(ALICE, 7);
        const before = await auth(ALICE);
        const held = gh.hold(TOKEN_EXCHANGE);
        const refresh = activeAuthorization(deps(), before, true).catch((error) => error);

        await held.reached;
        // GitHub already retired the stored tokens, so this can't be confirmed, and says so.
        expect(await disconnectGithub(deps(), ALICE)).toEqual({ ok: true, revocation: "unconfirmed" });
        expect(gh.liveTokens(7)).toBe(1);
        held.release();
        expect(await refresh).toMatchObject({ code: "reconnect" });
        expect(gh.liveTokens(7)).toBe(0);
        expect(await store.load(ALICE)).toBeNull();
      });

      test("a refresh that loses to a new sign-in ends only itself", async () => {
        await connect(ALICE, 7);
        const held = gh.hold(TOKEN_EXCHANGE);
        const refresh = activeAuthorization(deps(), await auth(ALICE), true).catch((error) => error);

        await held.reached;
        await connect(ALICE, 7);
        held.release();
        await refresh;
        expect(gh.revoked.map((entry) => entry.scope)).toEqual(["token"]);
        expect((await status(ALICE)).state).toBe("connected");
      });
    });

    describe("two Organic users on one GitHub account", () => {
      test("one leaving doesn't break the other, and the last one out ends the grant", async () => {
        await connect(ALICE, 7);
        await connect(BOB, 7);
        const alice = await auth(ALICE);

        expect(await disconnectGithub(deps(), ALICE)).toEqual({ ok: true, revocation: "shared" });
        expect(gh.isLive(alice.tokens.accessToken)).toBe(false);
        expect((await status(BOB)).state).toBe("connected");
        expect((await read(BOB, "alice-gh/diary")).ok).toBe(true);
        expect(await disconnectGithub(deps(), BOB)).toEqual({ ok: true, revocation: "revoked" });
        expect(gh.revoked.map((entry) => entry.scope)).toEqual(["token", "grant"]);
        expect(gh.liveTokens(7)).toBe(0);
      });

      test("switching away from a shared account leaves the other user connected", async () => {
        await connect(ALICE, 7);
        await connect(BOB, 7);
        await connect(ALICE, 9);
        expect(gh.revoked.map((entry) => entry.scope)).toEqual(["token"]);
        expect((await status(BOB)).state).toBe("connected");
      });

      test("an abandoned second sign-in ends only its own token", async () => {
        await connect(ALICE, 7);
        const { epoch } = await store.guard(BOB);

        await disconnectGithub(deps(), BOB);
        await expect(
          completeGithubAuthorization(deps(), BOB, {
            code: gh.code(7),
            redirectUri: CALLBACK,
            verifier: "v".repeat(48),
            epoch,
          })
        ).rejects.toMatchObject({ code: "disconnected" });
        expect((await status(ALICE)).state).toBe("connected");
        expect(gh.liveTokens(7)).toBe(1);
      });
    });

    describe("ending the grant never cuts off a sign-in that Organic reports as connected", () => {
      const refused = { code: "reconnect" };

      test("one that finishes while GitHub is still ending it", async () => {
        await connect(ALICE, 7);
        const grant = gh.hold(/\/grant$/, true);
        const leaving = disconnectGithub(deps(), ALICE);

        await grant.reached;
        let waited = 0;
        // GitHub answers only once the sign-in has started waiting for it.
        const sleep = async () => {
          waited++;
          grant.release();
          await leaving;
        };
        const signIn = await connect(BOB, 7, undefined, { ...deps(), sleep }).catch(
          (error: GithubAppError) => error
        );

        grant.release();
        expect(await leaving).toEqual({ ok: true, revocation: "revoked" });
        expect(waited).toBe(1);
        expect(signIn).toMatchObject(refused);
        expect(await store.load(BOB)).toBeNull();
        // Trying again works at once.
        await connect(BOB, 7);
        expect((await status(BOB)).state).toBe("connected");
      });

      test("one that GitHub answered just before it was ended", async () => {
        await connect(ALICE, 7);
        const list = gh.hold(USER_INSTALLATIONS);
        const signIn = connect(BOB, 7).catch((error: GithubAppError) => error);

        await list.reached;
        expect(await disconnectGithub(deps(), ALICE)).toEqual({ ok: true, revocation: "revoked" });
        list.release();
        expect(await signIn).toMatchObject(refused);
        expect(await store.load(BOB)).toBeNull();
      });

      test("a revoke GitHub never answers doesn't block the account for good", async () => {
        await connect(ALICE, 7);
        const down = { ...deps(), fetch: async () => Promise.reject(new Error("offline")) };

        expect(await disconnectGithub(down, ALICE)).toEqual({ ok: true, revocation: "unconfirmed" });
        await connect(ALICE, 7);
        expect((await status(ALICE)).state).toBe("connected");
      });
    });

    describe("signing in again as the same GitHub user", () => {
      test("ends the sign-in it replaces, so none is left behind that nobody can revoke", async () => {
        await connect(ALICE, 7);
        await connect(BOB, 7);
        await connect(ALICE, 7);
        expect(gh.liveTokens(7)).toBe(2);
        await disconnectGithub(deps(), ALICE);
        expect(gh.liveTokens(7)).toBe(1);
        expect((await status(BOB)).state).toBe("connected");
      });

      test("doesn't fail a read that was getting its repository token", async () => {
        await connect(ALICE, 7);
        const mint = gh.hold(/access_tokens$/);
        const reading = read(ALICE, "acme/shared");

        await mint.reached;
        await connect(ALICE, 7);
        mint.release();
        expect((await reading).ok).toBe(true);
      });

      test("doesn't let a read of an account disconnected meanwhile go ahead or fall back", async () => {
        await connect(ALICE, 7);
        const mint = gh.hold(/access_tokens$/);

        used.length = 0;
        const reading = read(ALICE, "acme/shared", true);

        await mint.reached;
        await connect(ALICE, 7);
        await disconnectGithub(deps(), ALICE, 22);
        mint.release();
        expect((await reading).ok).toBe(false);
        expect(used).toEqual([]);
      });

      test("doesn't fail a read that was using the old one", async () => {
        await connect(ALICE, 7);
        const refused = gh.hold(/^\/repos\/acme\/shared$/, true);
        const reading = read(ALICE, "acme/shared");

        await refused.reached;
        await connect(ALICE, 7);
        refused.release();
        expect((await reading).ok).toBe(true);
      });
    });

    describe("revocation says only what GitHub confirmed", () => {
      const expire = () => (clock = 9 * 3600_000);

      test("an expired token is refreshed so the grant can really be ended", async () => {
        await connect(ALICE, 7);
        gh.kill((await auth(ALICE)).tokens.accessToken);
        expire();
        expect(await disconnectGithub(deps(), ALICE)).toEqual({ ok: true, revocation: "revoked" });
        expect(gh.liveTokens(7)).toBe(0);
      });

      test("with GitHub's refresh down, everything here is deleted and it says unconfirmed", async () => {
        await connect(ALICE, 7);
        gh.kill((await auth(ALICE)).tokens.accessToken);
        expire();
        gh.refreshDown = true;
        expect(await disconnectGithub(deps(), ALICE)).toEqual({ ok: true, revocation: "unconfirmed" });
        expect(await store.load(ALICE)).toBeNull();
        expect(await store.listLinks(ALICE)).toEqual([]);
      });

      test("the same when GitHub can't be reached at all, or the user revoked there first", async () => {
        await connect(ALICE, 7);
        const down = {
          ...deps(),
          fetch: async () => {
            throw new TypeError("fetch failed");
          },
        };

        expect(await disconnectGithub(down, ALICE)).toEqual({ ok: true, revocation: "unconfirmed" });
        await connect(ALICE, 7);
        gh.endGrant(7);
        expect(await disconnectGithub(deps(), ALICE)).toEqual({ ok: true, revocation: "unconfirmed" });
        expect(await store.load(ALICE)).toBeNull();
        expect(await disconnectGithub(deps(), ALICE)).toEqual({ ok: true, revocation: "none" });
      });

      test("a failed check afterwards doesn't turn a finished disconnect into an error", async () => {
        await connect(ALICE, 7);
        const { as } = browser();
        const broken = store.listLinks;

        store.listLinks = async () => {
          throw new Error("storage down");
        };
        try {
          const res = await as(ALICE).disconnect(post());

          expect(res.status).toBe(200);
          expect(await res.json()).toEqual({ ok: true, revocation: "revoked", status: null });
        } finally {
          store.listLinks = broken;
        }
      });
    });

    describe("GitHub's notices are hints", () => {
      test("a late revoked notice leaves a newer connection alone", async () => {
        await both();
        await disconnectGithub(deps(), ALICE);
        await connect(ALICE, 7);
        await revokedNotice(7);
        expect((await status(ALICE)).state).toBe("connected");
      });

      test("an expired token isn't mistaken for a revoked one", async () => {
        await connect(ALICE, 7);
        gh.kill((await auth(ALICE)).tokens.accessToken);
        clock = 9 * 3600_000;
        await revokedNotice(7);
        expect((await auth(ALICE)).generation).toBe(1);
      });

      test("a real revoke drops that sign-in for each user, keeps the links and asks to reconnect", async () => {
        await both();
        gh.endGrant(8);
        await revokedNotice(8);
        expect(await store.load(BOB)).toBeNull();
        expect(await status(BOB)).toMatchObject({ state: "reconnect" });
        expect((await status(ALICE)).state).toBe("connected");
      });

      test("a sign-in that finishes during the check is kept", async () => {
        await connect(ALICE, 7);
        gh.endGrant(7);
        const held = gh.hold(TOKEN_EXCHANGE);
        const notice = revokedNotice(7);

        await held.reached;
        await connect(ALICE, 7);
        held.release();
        await notice;
        expect((await status(ALICE)).state).toBe("connected");
      });

      test("with no answer from GitHub nothing is deleted, and the delivery is reported failed", async () => {
        await connect(ALICE, 7);
        const down = {
          ...deps(),
          fetch: async () => {
            throw new TypeError("fetch failed");
          },
        };

        await expect(
          applyGithubWebhook(down, "github_app_authorization", { action: "revoked", sender: { id: 7 } })
        ).rejects.toThrow("incomplete");
        // The App's own credentials being refused says nothing about the user either.
        gh.kill((await auth(ALICE)).tokens.accessToken);
        const refused = {
          ...deps(),
          fetch: async (input: string, init?: RequestInit) =>
            input.includes("/login/oauth/")
              ? Response.json({ error: "incorrect_client_credentials" })
              : gh.fetch(input, init),
        };

        await expect(
          applyGithubWebhook(refused, "github_app_authorization", { action: "revoked", sender: { id: 7 } })
        ).rejects.toThrow("incomplete");
        expect(await store.load(ALICE)).not.toBeNull();
      });

      test("a late created notice doesn't revive a deleted installation, or relink a disconnected one", async () => {
        await both();
        const created = () =>
          applyGithubWebhook(deps(), "installation", {
            action: "created",
            installation: { id: 22, account: { login: "acme", type: "Organization" } },
            sender: { id: 7 },
          });

        await disconnectGithub(deps(), ALICE, 22);
        await created();
        expect(await link(ALICE, 22)).toBe("unlinked");
        await relinkGithubInstallation(deps(), ALICE, 22);
        gh.installations.delete(22);
        await applyGithubWebhook(deps(), "installation", { action: "deleted", installation: { id: 22 } });
        await created();
        expect(await link(ALICE, 22)).toBe("removed");
      });

      test("deleted during a check is not overwritten by the check's older list", async () => {
        await both();
        const held = gh.hold(REPO_COUNT);
        const check = status(ALICE);

        await held.reached;
        gh.installations.delete(22);
        await applyGithubWebhook(deps(), "installation", { action: "deleted", installation: { id: 22 } });
        held.release();
        await check;
        expect(await link(ALICE, 22)).toBe("removed");
        expect(await link(ALICE, 11)).toBe("active");
      });

      test("a suspended organization blocks everyone, and unsuspending leaves a disconnected link alone", async () => {
        await both();
        await disconnectGithub(deps(), BOB, 22);
        await applyGithubWebhook(deps(), "installation", { action: "suspend", installation: { id: 22 } });
        expect(await link(ALICE, 22)).toBe("suspended");
        await applyGithubWebhook(deps(), "installation", { action: "unsuspend", installation: { id: 22 } });
        expect([await link(ALICE, 22), await link(BOB, 22)]).toEqual(["active", "unlinked"]);
      });
    });

    describe("a disconnected account stays disconnected", () => {
      beforeEach(async () => {
        await connect(ALICE, 7);
        await disconnectGithub(deps(), ALICE, 22);
      });

      test("through Reconnect, a revoked grant and an expired session", async () => {
        await connect(ALICE, 7);
        expect(await link(ALICE, 22)).toBe("unlinked");
        gh.endGrant(7);
        await revokedNotice(7);
        await connect(ALICE, 7);
        expect(await link(ALICE, 22)).toBe("unlinked");
        expect(await link(ALICE, 11)).toBe("active");
      });

      test("through adding a different organization", async () => {
        gh.installations.set(44, { id: 44, login: "newco", type: "Organization", repos: ["site"] });
        gh.users.get(7)!.installations.push(44);
        const { as } = browser();
        const start = await urlOf(await as(ALICE).connect(post({ intent: "add-org" })));
        const mid = await as(ALICE).callback(
          back(`installation_id=44&setup_action=install&state=${stateIn(start)}`)
        );

        await as(ALICE).callback(back(`code=${gh.code(7)}&state=${stateIn(location(mid))}`));
        expect([await link(ALICE, 44), await link(ALICE, 22)]).toEqual(["active", "unlinked"]);
      });

      test("through a reinstall, which gives it a new installation id", async () => {
        gh.installations.delete(22);
        gh.installations.set(55, { id: 55, login: "acme-renamed", type: "Organization", repos: ["shared"] });
        // Renamed as well: the account's numeric id is what counts.
        const { accountId } = (await store.listLinks(ALICE)).find((l) => l.installationId === 22)!;

        gh.installations.get(55)!.accountId = accountId!;
        gh.users.get(7)!.installations = [11, 55];
        const after = await status(ALICE);

        expect(after.accounts.map((a) => [a.login, a.status])).toContainEqual(["acme-renamed", "unlinked"]);
        expect(await link(ALICE, 22)).toBeUndefined();
        expect(await link(ALICE, 55)).toBe("unlinked");
        // Installing it again from Organic is a clear yes.
        await connect(ALICE, 7, {
          installationId: 55,
          unlinks: (await store.guard(ALICE)).unlinks,
        });
        expect(await link(ALICE, 55)).toBe("active");
      });

      test("until its own Reconnect, which needs GitHub to list it still", async () => {
        const { as } = browser();
        const relink = () => as(ALICE).connect(post({ intent: "relink", installationId: 22 }));

        gh.users.get(7)!.installations = [11];
        expect((await relink()).status).toBe(404);
        expect((await status(ALICE)).accounts.map((a) => a.installationId)).toEqual([11]);
        gh.users.get(7)!.installations = [11, 22];
        const res = await relink();

        expect(res.status).toBe(200);
        expect(await link(ALICE, 22)).toBe("active");
        expect((await read(ALICE, "acme/payroll")).ok).toBe(true);
      });

      test("when it is disconnected again while an older Reconnect is still running", async () => {
        const count = gh.hold(REPO_COUNT);
        const reconnecting = relinkGithubInstallation(deps(), ALICE, 22);

        await count.reached;
        await disconnectGithub(deps(), ALICE, 22);
        count.release();
        expect(await reconnecting).toEqual({ ok: false, code: "superseded" });
        expect(await link(ALICE, 22)).toBe("unlinked");
      });

      test("when it is disconnected again while an install is still open on GitHub", async () => {
        const { unlinks } = await store.guard(ALICE);

        await disconnectGithub(deps(), ALICE, 22);
        await connect(ALICE, 7, { installationId: 22, unlinks });
        expect(await link(ALICE, 22)).toBe("unlinked");
        await connect(ALICE, 7, { installationId: 22, unlinks: unlinks + 1 });
        expect(await link(ALICE, 22)).toBe("active");
      });

      test("when an outside link imitates GitHub's return during a real install", async () => {
        const { as } = browser();

        await as(ALICE).connect(post({ intent: "add-org" }));
        for (const state of ["", "&state=" + "x".repeat(43)]) {
          const res = await as(ALICE).callback(back(`setup_action=install&installation_id=22${state}`));

          expect(location(res)).toBe("/settings?github=returned");
        }
        expect(await link(ALICE, 22)).toBe("unlinked");
      });

      test("with every account disconnected, signing in again doesn't demand a new install", async () => {
        await disconnectGithub(deps(), ALICE, 11);
        const result = await connect(ALICE, 7);

        expect(result.needsInstall).toBe(false);
        expect(result.links.every((entry) => entry.status === "unlinked")).toBe(true);
      });

      test("a different GitHub user starts clean, also after the old grant was revoked", async () => {
        gh.endGrant(7);
        await revokedNotice(7);
        await connect(ALICE, 9);
        expect((await store.listLinks(ALICE)).map((l) => [l.installationId, l.status])).toEqual([
          [22, "active"],
        ]);
      });
    });

    describe("sign-in", () => {
      test("a first connect offers a choice of GitHub account; Reconnect suggests the current one", async () => {
        const { as } = browser();
        const first = (await urlOf(await as(ALICE).connect(post()))).searchParams;

        expect([first.get("prompt"), first.get("login")]).toEqual(["select_account", null]);
        await connect(ALICE, 7);
        const again = (await urlOf(await as(ALICE).connect(post()))).searchParams;

        expect([again.get("prompt"), again.get("login")]).toEqual([null, "alice-gh"]);
      });

      test("a waiting organization request doesn't follow the user to another GitHub account", async () => {
        await connect(ALICE, 7);
        await store.setPendingOrgRequest(ALICE, new Date().toISOString());
        await connect(ALICE, 7);
        expect((await status(ALICE)).pendingOrgRequest).toBe(true);
        await connect(ALICE, 9);
        expect((await status(ALICE)).pendingOrgRequest).toBe(false);
      });

      test("a change made while it finishes is kept", async () => {
        await connect(ALICE, 7);
        const held = gh.hold(REPO_COUNT);
        const job = connect(ALICE, 7);

        await held.reached;
        await disconnectGithub(deps(), ALICE, 22);
        held.release();
        await job;
        expect(await link(ALICE, 22)).toBe("unlinked");
      });

      test("a sign-in that fails halfway leaves no live token and the old connection intact", async () => {
        await connect(ALICE, 7);
        const before = await auth(ALICE);
        const failing = {
          ...deps(),
          fetch: async (input: string, init?: RequestInit) =>
            USER_INSTALLATIONS.test(new URL(input).pathname)
              ? new Response("{}", { status: 502 })
              : gh.fetch(input, init),
        };

        await expect(
          completeGithubAuthorization(failing, ALICE, {
            code: gh.code(7),
            redirectUri: CALLBACK,
            verifier: "v".repeat(48),
            epoch: (await store.guard(ALICE)).epoch,
          })
        ).rejects.toBeInstanceOf(GithubAppError);
        expect(gh.liveTokens(7)).toBe(1);
        expect((await auth(ALICE)).connectionId).toBe(before.connectionId);
      });
    });

    describe("trouble along the way", () => {
      test("a renamed repo says so instead of blaming the connection", async () => {
        await connect(ALICE, 7);
        gh.renamed.add("acme/old-name");
        expect(await read(ALICE, "acme/old-name", true)).toMatchObject({
          ok: false,
          error: expect.stringContaining("renamed or moved"),
        });
        expect((await status(ALICE)).state).toBe("connected");
      });

      test("a suspended organization is named as the reason, and never falls back", async () => {
        await connect(ALICE, 7);
        gh.installations.get(22)!.suspended = true;
        used.length = 0;
        await status(ALICE);
        expect(await read(ALICE, "acme/shared", true)).toMatchObject({
          ok: false,
          error: expect.stringContaining("suspended for acme"),
        });
        // Still true once the user has also revoked Organic on GitHub.
        gh.endGrant(7);
        await revokedNotice(7);
        expect((await read(ALICE, "acme/shared", true)).ok).toBe(false);
        expect(used).toEqual([]);
      });

      test("a repo count that times out is unknown, and the rest of the check still counts", async () => {
        await connect(ALICE, 7);
        gh.installations.get(11)!.repos.push("site");
        gh.users.get(7)!.canRead.push("alice-gh/site");
        const flaky = {
          ...deps(),
          fetch: async (input: string, init?: RequestInit) => {
            if (input.includes("/installations/22/repositories")) throw new TypeError("timed out");

            return gh.fetch(input, init);
          },
        };
        const result = await githubConnectionStatus(flaky, ALICE);

        expect(result.state).toBe("connected");
        expect(result.accounts.map((a) => [a.login, a.repoCount]).sort()).toEqual([
          ["acme", 2],
          ["alice-gh", 2],
        ]);
      });

      test("a storage blip right after a refresh doesn't lose the only working tokens", async () => {
        await connect(ALICE, 7);
        const rotate = store.rotateTokens;
        let failures = 2;

        store.rotateTokens = async (...args) => {
          if (failures-- > 0) throw new Error("storage down");

          return rotate.apply(store, args);
        };
        try {
          await activeAuthorization(deps(), await auth(ALICE), true);
        } finally {
          store.rotateTokens = rotate;
        }
        expect(gh.isLive((await auth(ALICE)).tokens.accessToken)).toBe(true);
        expect((await auth(ALICE)).generation).toBe(1);
      });

      test("tokens another server is still saving are waited for, not reported as Reconnect", async () => {
        await connect(ALICE, 7);
        const before = await auth(ALICE);
        // The other server: GitHub has given it new tokens, but they aren't stored yet.
        const response = await gh.fetch("https://github.com/login/oauth/access_token", {
          method: "POST",
          body: JSON.stringify({ grant_type: "refresh_token", refresh_token: before.tokens.refreshToken }),
        });
        const fresh = (await response.json()) as { access_token: string; refresh_token: string };
        let waits = 0;
        const adopted = await activeAuthorization(
          {
            ...deps(),
            sleep: async () => {
              if (++waits !== 2) return;
              await store.rotateTokens(ALICE, before, {
                accessToken: fresh.access_token,
                refreshToken: fresh.refresh_token,
                expiresAt: null,
                refreshExpiresAt: null,
              });
            },
          },
          before,
          true
        );

        expect(adopted.tokens.accessToken).toBe(fresh.access_token);
        expect(waits).toBe(2);
      });

      test("a malformed private key is unavailable, and never the deployment token", async () => {
        await connect(ALICE, 7);
        const broken = {
          ...deps(),
          config: { ...testAppConfig(), privateKey: "-----BEGIN RSA PRIVATE KEY-----\nnope" },
        };

        await expect(resolveGithubRepoAccess(broken, ALICE, "acme", "shared")).rejects.toMatchObject({
          code: "unavailable",
        });
      });

      test("without an App configured, a leftover connection is shown and can be deleted", async () => {
        await connect(ALICE, 7);
        const { as } = browser();
        const routes = as(ALICE, false);
        const shown = (await (await routes.status(back(""))).json()) as { status: { state: string; login: string } };

        expect(shown.status).toMatchObject({ state: "unconfigured", login: "alice-gh" });
        const res = await routes.disconnect(post());

        expect(await res.json()).toMatchObject({ ok: true, revocation: "unconfirmed" });
        expect(await store.load(ALICE)).toBeNull();
        expect((await routes.connect(post())).status).toBe(503);
      });

      test("without an App, one account can still be disconnected, and later sign-ins don't wait", async () => {
        await connect(ALICE, 7);
        const routes = browser().as(ALICE, false);

        expect(await (await routes.disconnect(post({ installationId: 22 }))).json()).toMatchObject({ ok: true });
        expect(await link(ALICE, 22)).toBe("unlinked");
        await routes.disconnect(post());
        expect((await store.revocation(7)).running).toBe(false);
      });

      test("without an App, a storage failure is an error, never an empty connection", async () => {
        const broken = { ...store, load: async () => Promise.reject(new Error("down")) };
        const routes = createGithubAppHandlers({
          actor: async () => ({ owner: ALICE }),
          service: () => null,
          store: broken,
          limit: async () => ({ success: true }),
          cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
          callbackUrl: () => CALLBACK,
          settingsUrl: (result) => result,
        });

        expect((await routes.status(back(""))).status).toBe(503);
      });

      test("only the user's own refusal is called a cancellation", async () => {
        const { as } = browser();

        expect(location(await as(ALICE).callback(back("error=access_denied")))).toContain("denied");
        for (const error of ["application_suspended", "redirect_uri_mismatch"]) {
          expect(location(await as(ALICE).callback(back(`error=${error}`)))).toBe("/settings?github=error");
        }
      });
    });
  });
}
