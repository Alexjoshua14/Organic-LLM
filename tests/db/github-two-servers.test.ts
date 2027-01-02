import type { WorkerReply, WorkerRequest } from "./server-worker";

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";

import { databaseHarness } from "./harness";

import { ALICE, BOB, fakeGithub } from "@/tests/helpers/github-app-fakes";

/**
 * Two separate processes, so nothing in memory is shared: only the database and GitHub are.
 */
const { store } = databaseHarness;
const TOKEN_EXCHANGE = /^\/login\/oauth\/access_token$/;
const REPO_COUNT = /^\/user\/installations\/\d+\/repositories$/;
let gh = fakeGithub();
let web: ReturnType<typeof Bun.serve>;

function startServer() {
  const waiting = new Map<number, (reply: WorkerReply) => void>();
  let serial = 0;
  let ready!: () => void;
  const started = new Promise<void>((resolve) => (ready = resolve));
  const proc = Bun.spawn(
    [
      process.execPath,
      "--no-env-file",
      "--conditions",
      "react-server",
      "--preload",
      "./tests/db/local-postgrest.ts",
      "tests/db/server-worker.ts",
    ],
    {
      env: { ...process.env, FAKE_GITHUB_URL: `http://127.0.0.1:${web.port}` },
      stdio: ["ignore", "inherit", "inherit"],
      ipc(reply: WorkerReply) {
        if (reply.id === 0) return ready();
        waiting.get(reply.id)?.(reply);
        waiting.delete(reply.id);
      },
    }
  );

  return {
    started,
    stop: () => proc.kill(),
    /** The result, or the error code as `{ error }`. */
    call<T = unknown>(op: WorkerRequest["op"], owner: string, ...args: string[]): Promise<T> {
      const id = ++serial;

      return new Promise((resolve) => {
        waiting.set(id, (reply) => resolve((reply.error ? { error: reply.error } : reply.value) as T));
        proc.send({ id, op, owner, args } satisfies WorkerRequest);
      });
    },
  };
}
let one: ReturnType<typeof startServer>;
let two: ReturnType<typeof startServer>;

beforeAll(async () => {
  web = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 60,
    async fetch(req) {
      const url = new URL(req.url);
      const body = await req.text();

      return gh.fetch(`https:/${url.pathname}${url.search}`, {
        method: req.method,
        headers: req.headers,
        ...(body ? { body } : {}),
      });
    },
  });
  one = startServer();
  two = startServer();
  await Promise.all([one.started, two.started]);
});
afterAll(() => {
  one?.stop();
  two?.stop();
  void web?.stop(true);
});
beforeEach(async () => {
  await databaseHarness.reset();
  gh = fakeGithub();
  gh.installations.set(11, { id: 11, login: "alice-gh", type: "User", repos: ["diary"] });
  gh.installations.set(22, { id: 22, login: "acme", type: "Organization", repos: ["shared"] });
  gh.users.set(7, { id: 7, login: "alice-gh", installations: [11, 22], canRead: ["alice-gh/diary", "acme/shared"] });
});

const signIn = async (server: typeof one, owner = ALICE) =>
  server.call("signIn", owner, gh.code(7), String((await store.guard(owner)).epoch));
const stored = async (owner = ALICE) => {
  const connection = await store.load(owner);

  return connection?.kind === "app" ? connection.authorization : null;
};

test("both refreshing at once end on the same working token, with no false Reconnect", async () => {
  await signIn(one);
  for (let round = 1; round <= 5; round++) {
    const [a, b] = await Promise.all([one.call("refresh", ALICE), two.call("refresh", ALICE)]);
    const current = await stored();

    // The later one may also have refreshed again after the first was saved; what's stored works.
    expect(typeof a).toBe("string");
    expect(typeof b).toBe("string");
    expect([a, b]).toContain(current!.tokens.accessToken);
    expect(gh.isLive(current!.tokens.accessToken)).toBe(true);
    expect(gh.liveTokens(7)).toBe(1);
  }
});

test("the second server waits while the first is between refreshing and saving", async () => {
  await signIn(one);
  const held = gh.hold(TOKEN_EXCHANGE);
  const first = one.call<string>("refresh", ALICE);

  await held.reached;
  const second = two.call<string>("refresh", ALICE);

  await Bun.sleep(300);
  held.release();
  expect(await second).toBe(await first);
  expect((await stored())!.generation).toBe(1);
});

test("Disconnect all on one server beats a refresh on the other, and no token survives", async () => {
  await signIn(one);
  const held = gh.hold(TOKEN_EXCHANGE);
  const refresh = one.call("refresh", ALICE);

  await held.reached;
  expect(await two.call("disconnect", ALICE)).toEqual({ ok: true, revocation: "unconfirmed" });
  held.release();
  expect(await refresh).toEqual({ error: "reconnect" });
  expect(await stored()).toBeNull();
  expect(gh.liveTokens(7)).toBe(0);
});

test("Disconnect all on one server beats a sign-in finishing on the other", async () => {
  const held = gh.hold(REPO_COUNT);
  const job = signIn(one);

  await held.reached;
  await two.call("disconnect", ALICE);
  held.release();
  expect(await job).toEqual({ error: "disconnected" });
  expect(await stored()).toBeNull();
  expect(await store.listLinks(ALICE)).toEqual([]);
  expect(gh.liveTokens(7)).toBe(0);
});

test("disconnecting one account on one server beats a check on the other, and its cached token", async () => {
  await signIn(one);
  expect(await one.call("read", ALICE, "acme", "shared")).toMatchObject({ installationId: 22 });
  const held = gh.hold(REPO_COUNT);
  const check = one.call("status", ALICE);

  await held.reached;
  await two.call("disconnect", ALICE, "22");
  held.release();
  await check;
  expect((await store.listLinks(ALICE)).find((l) => l.installationId === 22)?.status).toBe("unlinked");
  expect(await one.call("read", ALICE, "acme", "shared")).toBeNull();
});

test("two people on one GitHub account leave from different servers at once: the grant ends, once", async () => {
  for (let round = 0; round < 5; round++) {
    await signIn(one, ALICE);
    await signIn(two, BOB);
    const results = await Promise.all([one.call("disconnect", ALICE), two.call("disconnect", BOB)]);
    const outcomes = results.map((result) => (result as { revocation: string }).revocation);

    expect(outcomes).toContain("revoked");
    expect(gh.liveTokens(7)).toBe(0);
  }
});

test("the last user leaving on one server never leaves a dead sign-in behind on the other", async () => {
  for (let round = 0; round < 8; round++) {
    await signIn(one, ALICE);
    const signingIn = signIn(two, BOB);

    await Bun.sleep(round * 2);
    await one.call("disconnect", ALICE);
    await signingIn;
    const bob = await stored(BOB);

    // Either Bob is connected with a token GitHub accepts, or he was told it failed.
    if (bob) expect(gh.isLive(bob.tokens.accessToken)).toBe(true);
    expect(gh.liveTokens(7)).toBe(bob ? 1 : 0);
    await two.call("disconnect", BOB);
  }
});

test("a pile of mixed work on both servers never outlives one Disconnect all", async () => {
  for (let round = 0; round < 6; round++) {
    await signIn(one);
    // Every sign-in was clicked before the disconnect.
    const epoch = String((await store.guard(ALICE)).epoch);
    const work = Array.from({ length: 12 }, (_, i) => {
      const server = i % 2 ? one : two;

      switch (i % 4) {
        case 0:
          return server.call("status", ALICE);
        case 1:
          return server.call("read", ALICE, "acme", "missing");
        case 2:
          return server.call("refresh", ALICE);
        default:
          return server.call("signIn", ALICE, gh.code(7), epoch);
      }
    });

    await Bun.sleep(round * 10);
    await two.call("disconnect", ALICE);
    await Promise.all(work);
    expect(await stored()).toBeNull();
    expect(await store.listLinks(ALICE)).toEqual([]);
    expect(gh.liveTokens(7)).toBe(0);
  }
}, 60_000);
