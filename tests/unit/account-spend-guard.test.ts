import { describe, expect, test } from "bun:test";

import { createMemorySpendStore, createSpendGuard, spendKey } from "@/lib/spend-guard/guard";
import { SPEND_POLICY } from "@/lib/spend-guard/policy";
import { spendLimitBody, spendLimitResponse } from "@/lib/spend-guard/errors";
import { emptySpendState, reserve, settle, snapshotSpend } from "@/lib/spend-guard/state";

const hour = 60 * 60 * 1000;
const cold = (inputMicros: number) => ({
  inputMicros,
  outputMicrosPerToken: 1,
  maxOutputTokens: 100,
});
const noDelay = async () => {};

describe("account spend limits", () => {
  test("two instances cannot double-spend a cold second even after instant settlements", async () => {
    let now = 1_000_000;
    const store = createMemorySpendStore();
    const deps = { store, now: () => now, sleep: noDelay };
    const instances = [createSpendGuard(deps), createSpendGuard(deps)];
    const attempts = await Promise.allSettled(
      Array.from({ length: 12 }, async (_, index) => {
        const guard = instances[index % 2]!;
        const grant = await guard.reserveSpend("one", cold(50_000));
        await guard.settleSpend("one", grant.holdId, { kind: "completed", actualMicros: 1 });
        return grant;
      })
    );
    expect(attempts.filter((x) => x.status === "fulfilled")).toHaveLength(5);
    const [guard] = instances;
    expect((await guard!.readSpendStatus("one")).snapshot.rollingMicros).toBe(5);
    await guard!.reserveSpend("other", cold(250_000));
    now += 999;
    await expect(guard!.reserveSpend("one", cold(1))).rejects.toMatchObject({
      body: { scope: "pace" },
    });
    now++;
    expect((await guard!.reserveSpend("one", cold(250_000))).startAt).toBe(now);
    expect([...store.values.keys()].every((key) => !key.includes("one"))).toBe(true);
  });

  test("reserves the full five hours, including the final millisecond of a minute", async () => {
    const at = 59_999;
    let now = at;
    const guard = createSpendGuard({
      store: createMemorySpendStore(),
      now: () => now,
      policy: { ...SPEND_POLICY, reserveMargin: 1 },
    });
    const grant = await guard.reserveSpend("one", {
      ...cold(100_000),
      maxOutputTokens: 49_000,
      outputMicrosPerToken: 100,
    });
    await guard.settleSpend("one", grant.holdId, { kind: "completed", actualMicros: 5_000_000 });
    now += hour;
    const blocked = await guard.readSpendStatus("one");
    expect(blocked).toMatchObject({
      limited: true,
      scope: "rolling",
      resumeAt: 5 * hour + 60_000,
      snapshot: { bucketMicros: 500_000, availableMicros: 0 },
    });
    now = at + 5 * hour - 1;
    await expect(guard.reserveSpend("one", cold(1))).rejects.toMatchObject({
      body: { scope: "rolling" },
    });
    now = 5 * hour + 60_000;
    const opened = await guard.readSpendStatus("one");
    expect(opened.limited).toBe(false);
    expect(opened.snapshot.availableMicros).toBeCloseTo(2_500_000, 0);
    now += 6 * hour;
    expect((await guard.readSpendStatus("one")).snapshot.bucketMicros).toBe(5_000_000);
  });

  test("an overlapping arrival waits for the right debit and competes again", async () => {
    let now = 0;
    const waits: number[] = [];
    const guard = createSpendGuard({
      store: createMemorySpendStore(),
      now: () => now,
      sleep: async (ms) => {
        waits.push(ms);
        now += ms;
      },
    });
    await guard.reserveSpend("one", cold(50_000));
    now = 250;
    await guard.reserveSpend("one", cold(170_000));
    now = 300;
    const grant = await guard.reserveSpend("one", cold(120_000));
    expect(waits).toEqual([950]);
    expect(grant.startAt).toBe(1250);
    await expect(guard.reserveSpend("one", cold(250_001))).rejects.toMatchObject({
      body: { scope: "too_large", code: "spend_limit" },
    });
  });

  test("race for the final reservation across unrelated instances", async () => {
    const store = createMemorySpendStore();
    const policy = { ...SPEND_POLICY, bucketCapacityMicros: 110_110, reserveMargin: 1.1 };
    const attempts = await Promise.allSettled(
      Array.from({ length: 8 }, () =>
        createSpendGuard({ store, policy, sleep: noDelay, now: () => 5 }).reserveSpend(
          "one",
          cold(100_000)
        )
      )
    );
    expect(attempts.filter((x) => x.status === "fulfilled")).toHaveLength(1);
  });

  test("cancel before dispatch releases the charge and cold slot, never twice", async () => {
    const guard = createSpendGuard({ store: createMemorySpendStore(), now: () => 0 });
    const controller = new AbortController();
    controller.abort();
    await expect(
      guard.reserveSpend("one", cold(1), { signal: controller.signal })
    ).rejects.toThrow();
    const g = await guard.reserveSpend("one", cold(250_000));
    expect((await guard.settleSpend("one", g.holdId, { kind: "released" })).settled).toBe(true);
    expect((await guard.settleSpend("one", g.holdId, { kind: "released" })).settled).toBe(false);
    expect((await guard.readSpendStatus("one")).snapshot.availableMicros).toBe(5_000_000);
    await guard.reserveSpend("one", cold(250_000));
  });

  test("unknown usage stays held, actual overruns accrue debt, duplicate ID does not permit a second dispatch", () => {
    const r = { ...cold(10_000), holdId: "alpha" };
    const first = reserve(emptySpendState(0), r, 0);
    expect(first.outcome.ok).toBe(true);
    expect(reserve(first.state, r, 0).outcome.ok).toBe(false);
    const unknown = settle(first.state, r.holdId, { kind: "unknown" }, 0);
    expect(unknown.chargedMicros).toBe(11_110);
    const over = settle(first.state, r.holdId, { kind: "completed", actualMicros: 6_000_000 }, 0);
    expect(snapshotSpend(over.state, 0)).toMatchObject({
      bucketMicros: -1_000_000,
      availableMicros: 0,
    });
    expect(settle(first.state, r.holdId, { kind: "unknown" }, hour).settled).toBe(false);
    expect(snapshotSpend(first.state, hour).rollingMicros).toBe(11_110);
  });

  test("bad store data or a failed compare-and-set never grants a fresh balance", async () => {
    const store = createMemorySpendStore();
    const guard = createSpendGuard({ store, sleep: noDelay });
    for (const bad of ["unexpected", "sg1:{", "sg1:{}"]) {
      store.values.set(spendKey("one"), bad);
      await expect(guard.reserveSpend("one", cold(123))).rejects.toMatchObject({
        body: { status: 503 },
      });
      await expect(guard.readSpendStatus("one")).rejects.toMatchObject({ body: { status: 503 } });
    }
    store.values.clear();
    store.cas = async () => false;
    await expect(guard.reserveSpend("one", cold(1))).rejects.toMatchObject({
      body: { code: "spend_unavailable" },
    });
    await expect(guard.reserveSpend("one", cold(NaN))).rejects.toMatchObject({
      body: { status: 503 },
    });
  });

  test("the HTTP response gives an absolute retry time, no cache and no bogus retry on oversize requests", () => {
    const response = spendLimitResponse(spendLimitBody("rolling", 20_500), 10_000);
    expect(response.status).toBe(429);
    expect(response.headers.get("retry-after")).toBe("11");
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(spendLimitResponse(spendLimitBody("too_large", null)).headers.has("retry-after")).toBe(
      false
    );
  });
});
