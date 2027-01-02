import type {
  GithubConnectionStore,
  GithubInstallationLink,
  GithubSignInCommit,
} from "@/lib/github/app/types";
import type { GithubUserTokens } from "@/lib/github/app/api";

import { beforeEach, describe, expect, test } from "bun:test";

import { ALICE, BOB } from "@/tests/helpers/github-app-fakes";

/** Synthetic GitHub user ids. */
const OCTO = 7;
const HUBOT = 9;
const AT = "2026-12-15T12:00:00.000Z";

export type GithubStoreHarness = {
  store: GithubConnectionStore;
  /** Clears both owners. */
  reset(): Promise<void>;
  /** Saves a token connection from before the App. */
  putLegacy(owner: string): Promise<void>;
};

let serial = 0;

export function testTokens(name = `t${++serial}`): GithubUserTokens {
  return {
    accessToken: `ghu_${name}`,
    refreshToken: `ghr_${name}`,
    expiresAt: Date.parse(AT),
    refreshExpiresAt: null,
  };
}

export function testLink(
  installationId: number,
  overrides: Partial<GithubInstallationLink> = {}
): GithubInstallationLink {
  return {
    installationId,
    accountId: installationId * 10,
    accountLogin: `account-${installationId}`,
    accountType: "Organization",
    status: "active",
    repoSelection: "selected",
    repoCount: 2,
    linkedAt: AT,
    ...overrides,
  };
}

/**
 * The rules every GitHub connection store must keep. Runs against the in-memory store in the unit
 * suite and against real Postgres through PostgREST in CI (`tests/db`).
 */
export function githubStoreContract(name: string, harness: () => GithubStoreHarness) {
  describe(`GitHub connection store: ${name}`, () => {
    let store: GithubConnectionStore;

    beforeEach(async () => {
      store = harness().store;
      await harness().reset();
    });

    /** What a sign-in reads before asking GitHub. */
    const expected = async (owner: string, githubUserId = OCTO) => ({
      ...(await store.guard(owner)),
      revocations: (await store.revocation(githubUserId)).serial,
    });

    async function signIn(
      owner: string,
      githubUserId = OCTO,
      links = [testLink(11), testLink(22)],
      tokens = testTokens()
    ) {
      // GitHub has answered any revoke an earlier step announced.
      await store.endRevocation(githubUserId);
      const saved = await store.commitSignIn(
        owner,
        await expected(owner, githubUserId),
        { githubUserId, login: `user-${githubUserId}`, tokens },
        links
      );

      if (saved.result !== "ok") throw new Error(`sign-in was ${saved.result}`);

      return saved;
    }
    const statuses = async (owner: string) =>
      Object.fromEntries((await store.listLinks(owner)).map((l) => [l.installationId, l.status]));

    test("a sign-in saves the connection and its links together", async () => {
      expect(await store.guard(ALICE)).toMatchObject({ revision: 0, githubUserId: null });
      const tokens = testTokens();
      const links = [
        testLink(11, { accountType: "User", repoSelection: "all", repoCount: null }),
        testLink(22, { accountId: null, status: "unlinked" }),
      ];
      const { authorization, replaced } = await signIn(ALICE, OCTO, links, tokens);

      expect(replaced).toBeNull();
      expect(await store.load(ALICE)).toEqual({ kind: "app", authorization });
      expect(authorization).toMatchObject({ owner: ALICE, githubUserId: OCTO, generation: 0, tokens });
      const saved = (await store.listLinks(ALICE)).sort((a, b) => a.installationId - b.installationId);

      expect(saved.map((l) => ({ ...l, linkedAt: new Date(l.linkedAt).toISOString() }))).toEqual(links);
      expect(await store.guard(ALICE)).toMatchObject({ githubUserId: OCTO });
      expect(await store.ownersForGithubUser(OCTO)).toEqual([ALICE]);
    });

    test("saving links is refused once anything changed, and otherwise replaces the whole set", async () => {
      const { authorization } = await signIn(ALICE);
      const before = await store.guard(ALICE);
      const expected = { revision: before.revision, connectionId: authorization.connectionId };

      expect(await store.unlink(ALICE, 22)).toBe(true);
      expect(await store.commitLinks(ALICE, expected, [testLink(11), testLink(22)])).toBe(false);
      expect(await statuses(ALICE)).toEqual({ 11: "active", 22: "unlinked" });

      const { revision } = await store.guard(ALICE);

      expect(
        await store.commitLinks(ALICE, { revision, connectionId: crypto.randomUUID() }, [testLink(33)])
      ).toBe(false);
      expect(
        await store.commitLinks(ALICE, { ...expected, revision }, [testLink(22), testLink(33)])
      ).toBe(true);
      expect(await statuses(ALICE)).toEqual({ 22: "active", 33: "active" });
      expect((await store.guard(ALICE)).revision).toBeGreaterThan(revision);
      expect(await store.commitLinks(ALICE, { ...expected, revision: revision + 1 }, [])).toBe(true);
      expect(await store.listLinks(ALICE)).toEqual([]);
    });

    test("Disconnect all removes everything and refuses work that started before it", async () => {
      const tokens = testTokens();
      const { authorization } = await signIn(ALICE, OCTO, [testLink(11)], tokens);
      const before = await store.guard(ALICE);

      expect(await store.disconnectAll(ALICE)).toEqual({
        kind: "app",
        githubUserId: OCTO,
        tokens,
        shared: false,
      });
      expect(await store.load(ALICE)).toBeNull();
      expect(await store.listLinks(ALICE)).toEqual([]);

      const value = { githubUserId: OCTO, login: "octo", tokens: testTokens() };
      const after = await store.guard(ALICE);

      expect(after).toEqual({
        revision: before.revision + 1,
        epoch: before.epoch + 1,
        unlinks: before.unlinks,
        githubUserId: null,
      });
      expect(
        await store.commitLinks(
          ALICE,
          { revision: before.revision, connectionId: authorization.connectionId },
          [testLink(11)]
        )
      ).toBe(false);
      expect(
        await store.commitLinks(
          ALICE,
          { revision: after.revision, connectionId: authorization.connectionId },
          [testLink(11)]
        )
      ).toBe(false);
      // Even with a fresh revision, the sign-in began before the disconnect.
      expect(
        await store.commitSignIn(
          ALICE,
          { ...(await expected(ALICE)), epoch: before.epoch },
          value,
          []
        )
      ).toEqual({ result: "superseded", shared: false });
      expect(await store.rotateTokens(ALICE, authorization, testTokens())).toBeNull();
      expect(await store.load(ALICE)).toBeNull();
      expect(await store.listLinks(ALICE)).toEqual([]);
    });

    test("a first sign-in is refused if the user disconnected while it was open", async () => {
      const clicked = await store.guard(ALICE);

      expect(await store.disconnectAll(ALICE)).toBeNull();
      const result = await store.commitSignIn(
        ALICE,
        { ...(await expected(ALICE)), epoch: clicked.epoch },
        { githubUserId: OCTO, login: "octo", tokens: testTokens() },
        [testLink(11)]
      );

      expect(result.result).toBe("superseded");
    });

    test("a sign-in that raced another change is told to start over", async () => {
      await signIn(ALICE);
      const guard = await expected(ALICE);

      await store.unlink(ALICE, 22);
      expect(
        await store.commitSignIn(
          ALICE,
          guard,
          { githubUserId: OCTO, login: "octo", tokens: testTokens() },
          [testLink(22)]
        )
      ).toEqual({ result: "conflict" });
      expect(await statuses(ALICE)).toEqual({ 11: "active", 22: "unlinked" });
    });

    test("Disconnect all returns the newest tokens and says who else uses the GitHub account", async () => {
      const { authorization } = await signIn(ALICE);

      await signIn(BOB);
      const newest = testTokens();

      await store.rotateTokens(ALICE, authorization, newest);
      expect(await store.disconnectAll(ALICE)).toMatchObject({ tokens: newest, shared: true });
      expect(await store.disconnectAll(BOB)).toMatchObject({ shared: false });
      expect(await store.disconnectAll(BOB)).toBeNull();
    });

    test("a new sign-in hands back the one it replaced, and switching GitHub account drops its waiting request", async () => {
      const old = testTokens();

      await signIn(ALICE, OCTO, [testLink(11)], old);
      await store.setPendingOrgRequest(ALICE, AT);
      // Signing in again as the same person keeps the request.
      const again = testTokens();
      const same = await signIn(ALICE, OCTO, [testLink(11)], again);

      // The new sign-in uses the same grant, so only the old tokens may be ended.
      expect(same.replaced).toEqual({ githubUserId: OCTO, tokens: old, shared: true });
      expect((await store.revocation(OCTO)).running).toBe(false);
      expect(same.authorization.pendingOrgRequestAt).not.toBeNull();

      const switched = await signIn(ALICE, HUBOT, [testLink(33)]);

      expect(switched.replaced).toEqual({ githubUserId: OCTO, tokens: again, shared: false });
      expect(switched.authorization.pendingOrgRequestAt).toBeNull();
      expect(await statuses(ALICE)).toEqual({ 33: "active" });

      await signIn(BOB, HUBOT);
      expect((await signIn(ALICE, OCTO)).replaced).toMatchObject({ githubUserId: HUBOT, shared: true });
    });

    test("a settled organization request is cleared with the save that settles it", async () => {
      const { authorization } = await signIn(ALICE);
      const pending = async () => {
        const stored = await store.load(ALICE);

        return stored?.kind === "app" ? stored.authorization.pendingOrgRequestAt : undefined;
      };

      await store.setPendingOrgRequest(ALICE, AT);
      let { revision } = await store.guard(ALICE);
      const { connectionId } = authorization;

      expect(await store.commitLinks(ALICE, { revision, connectionId }, [testLink(11)])).toBe(true);
      expect(await pending()).toBeTruthy();
      ({ revision } = await store.guard(ALICE));
      await store.commitLinks(ALICE, { revision, connectionId }, [testLink(11)], {
        clearPendingOrgRequest: true,
      });
      expect(await pending()).toBeNull();
    });

    test("token rotation is a compare-and-swap and leaves the revision alone", async () => {
      const { authorization } = await signIn(ALICE);
      const guard = await store.guard(ALICE);
      const tokens = testTokens();
      const rotated = await store.rotateTokens(ALICE, authorization, tokens);

      expect(rotated).toMatchObject({ generation: 1, tokens, connectionId: authorization.connectionId });
      expect(await store.rotateTokens(ALICE, authorization, testTokens())).toBeNull();
      expect(await store.guard(ALICE)).toEqual(guard);
      const next = await signIn(ALICE);

      expect(
        await store.rotateTokens(
          ALICE,
          { connectionId: authorization.connectionId, generation: 0 },
          testTokens()
        )
      ).toBeNull();
      expect(await store.load(ALICE)).toEqual({ kind: "app", authorization: next.authorization });
    });

    test("a dropped sign-in must be exactly the one named, and its links stay", async () => {
      const { authorization } = await signIn(ALICE);
      const rotated = (await store.rotateTokens(ALICE, authorization, testTokens()))!;

      expect(await store.dropConnection(ALICE, authorization)).toBe(false);
      expect(
        await store.dropConnection(ALICE, { ...rotated, connectionId: crypto.randomUUID() })
      ).toBe(false);
      const { revision } = await store.guard(ALICE);

      expect(await store.dropConnection(ALICE, rotated)).toBe(true);
      expect(await store.load(ALICE)).toBeNull();
      expect(await statuses(ALICE)).toEqual({ 11: "active", 22: "active" });
      // Whose links they are is still known, so a different GitHub user starts clean.
      expect(await store.guard(ALICE)).toMatchObject({ revision: revision + 1, githubUserId: OCTO });
    });

    test("an installation notice reaches every owner, only from the named states, and voids older checks", async () => {
      const alice = await signIn(ALICE);

      await signIn(BOB, HUBOT, [testLink(22), testLink(33)]);
      await store.unlink(BOB, 22);
      const before = { alice: await store.guard(ALICE), bob: await store.guard(BOB) };

      await store.setStatusForInstallation(22, "removed", ["active", "suspended"]);
      expect(await statuses(ALICE)).toEqual({ 11: "active", 22: "removed" });
      expect(await statuses(BOB)).toEqual({ 22: "unlinked", 33: "active" });
      expect(
        await store.commitLinks(
          ALICE,
          { revision: before.alice.revision, connectionId: alice.authorization.connectionId },
          [testLink(22)]
        )
      ).toBe(false);
      expect(await store.guard(BOB)).toEqual(before.bob);

      await store.setRepoCountForInstallation(33, "all", null);
      expect((await store.listLinks(BOB)).find((l) => l.installationId === 33)).toMatchObject({
        repoSelection: "all",
        repoCount: null,
      });
      expect((await store.guard(BOB)).revision).toBe(before.bob.revision + 1);
      expect((await store.listLinks(ALICE)).find((l) => l.installationId === 11)?.repoCount).toBe(2);
    });

    test("one owner's changes never touch another's", async () => {
      await signIn(ALICE);
      await signIn(BOB);
      const bob = async () =>
        JSON.stringify([await store.guard(BOB), await store.load(BOB), await store.listLinks(BOB)]);
      const before = await bob();

      expect(await store.unlink(ALICE, 11)).toBe(true);
      expect(await store.unlink(ALICE, 999)).toBe(false);
      await store.setPendingOrgRequest(ALICE, AT);
      await signIn(ALICE, HUBOT, [testLink(22)]);
      await store.disconnectAll(ALICE);
      expect(await bob()).toBe(before);
    });

    test("a legacy token is replaced by a sign-in, or deleted by Disconnect all", async () => {
      await harness().putLegacy(ALICE);
      expect((await store.load(ALICE))?.kind).toBe("pat");
      expect(await store.disconnectAll(ALICE)).toEqual({ kind: "pat" });
      expect(await store.load(ALICE)).toBeNull();

      await harness().putLegacy(ALICE);
      expect((await signIn(ALICE)).replaced).toBeNull();
      expect((await store.load(ALICE))?.kind).toBe("app");
    });

    test("of many saves racing from one revision, exactly one wins", async () => {
      const { authorization } = await signIn(ALICE);
      const { revision } = await store.guard(ALICE);
      const results = await Promise.all(
        Array.from({ length: 12 }, (_, i) =>
          store.commitLinks(ALICE, { revision, connectionId: authorization.connectionId }, [
            testLink(100 + i),
          ])
        )
      );

      expect(results.filter(Boolean)).toHaveLength(1);
      expect(await statuses(ALICE)).toEqual({ [100 + results.indexOf(true)]: "active" });
    });

    test("two people leaving one GitHub account at once: the last one out ends the grant", async () => {
      for (let round = 0; round < 10; round++) {
        await signIn(ALICE);
        await signIn(BOB);
        const left = await Promise.all([store.disconnectAll(ALICE), store.disconnectAll(BOB)]);

        expect(left.map((entry) => entry?.kind === "app" && entry.shared).sort()).toEqual([false, true]);
      }
    });

    test("a grant being ended holds back sign-ins for that GitHub account, on any connection, until it is over", async () => {
      const value = { githubUserId: OCTO, login: "octo", tokens: testTokens() };

      await signIn(ALICE);
      const before = await expected(BOB);

      expect(await store.disconnectAll(ALICE)).toMatchObject({ shared: false });
      expect((await store.revocation(OCTO)).running).toBe(true);
      // Bob's tokens may be about to die, whichever serial he read.
      expect(await store.commitSignIn(BOB, before, value, [])).toEqual({ result: "conflict" });
      expect(await store.commitSignIn(BOB, await expected(BOB), value, [])).toEqual({ result: "conflict" });
      expect((await store.commitSignIn(BOB, await expected(BOB, HUBOT), { ...value, githubUserId: HUBOT }, [])).result).toBe("ok");
      await store.disconnectAll(BOB);

      await store.endRevocation(OCTO);
      expect((await store.revocation(OCTO)).running).toBe(false);
      // Over, but it started after these tokens were last seen working.
      expect(
        await store.commitSignIn(BOB, { ...(await expected(BOB)), revocations: before.revocations }, value, [])
      ).toEqual({ result: "conflict" });
      expect((await store.commitSignIn(BOB, await expected(BOB), value, [])).result).toBe("ok");
    });

    test("only an account nobody is connected to can have its grant claimed, and every claim must end", async () => {
      await signIn(ALICE);
      const { serial } = await store.revocation(OCTO);

      expect(await store.claimRevocation(OCTO)).toBe(true);
      expect(await store.revocation(OCTO)).toEqual({ serial, running: false });
      await store.disconnectAll(ALICE);
      expect(await store.claimRevocation(OCTO)).toBe(false);
      await store.endRevocation(OCTO);
      expect(await store.revocation(OCTO)).toEqual({ serial: serial + 2, running: true });
      await store.endRevocation(OCTO);
      await store.endRevocation(OCTO);
      expect(await store.revocation(OCTO)).toEqual({ serial: serial + 2, running: false });
    });

    test("a sign-in racing the last user's Disconnect all is counted, or held back", async () => {
      for (let round = 0; round < 10; round++) {
        await signIn(ALICE);
        const guard = await expected(BOB);
        const value = { githubUserId: OCTO, login: "octo", tokens: testTokens() };
        const [commit, left] = await Promise.all([
          store.commitSignIn(BOB, guard, value, [testLink(44)]),
          store.disconnectAll(ALICE),
        ]);

        expect(left).toMatchObject({ shared: commit.result === "ok" });
        await store.disconnectAll(BOB);
        await store.endRevocation(OCTO);
        await store.endRevocation(OCTO);
      }
    });

    test("only disconnecting one account counts as a later change of mind", async () => {
      await signIn(ALICE);
      const { unlinks } = await store.guard(ALICE);

      await store.setStatusForInstallation(11, "suspended", ["active"]);
      await signIn(ALICE);
      expect((await store.guard(ALICE)).unlinks).toBe(unlinks);
      await store.unlink(ALICE, 22);
      expect((await store.guard(ALICE)).unlinks).toBe(unlinks + 1);
    });

    test("a sign-in racing Disconnect all either lands whole before it or not at all", async () => {
      for (let round = 0; round < 10; round++) {
        await signIn(ALICE);
        const guard = await expected(ALICE);
        const [commit, left] = (await Promise.all([
          store.commitSignIn(
            ALICE,
            guard,
            { githubUserId: OCTO, login: "octo", tokens: testTokens() },
            [testLink(44)]
          ),
          store.disconnectAll(ALICE),
        ])) as [GithubSignInCommit, { shared: boolean }];

        expect(["ok", "superseded"]).toContain(commit.result);
        // Each side told to end the grant answers for its own revoke, and nothing stays held.
        for (const side of [commit, left]) {
          if ("shared" in side && !side.shared) await store.endRevocation(OCTO);
        }
        expect((await store.revocation(OCTO)).running).toBe(false);
        expect(await store.load(ALICE)).toBeNull();
        expect(await store.listLinks(ALICE)).toEqual([]);
      }
    });
  });
}
