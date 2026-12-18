import { describe, expect, test } from "bun:test";

import {
  getSandboxVisitHref,
  orderBySandboxVisits,
  parseSandboxVisit,
  recordSandboxVisit,
  sandboxVisitStorageKey,
  type SandboxVisit,
} from "@/lib/sandbox/visits";

const day = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 18);
const owner = "owner";
const strata = "/sandbox/prototypes/strata";
const platform = "/sandbox/platform";

function createStorage() {
  const state = new Map<string, string>();

  return {
    getItem: (key: string) => state.get(key) ?? null,
    setItem: (key: string, value: string) => state.set(key, value),
  };
}

describe("sandbox visits", () => {
  test("uses a listed route rather than storing deep-link identifiers", () => {
    expect(getSandboxVisitHref("/sandbox/prototypes/")).toBe("/sandbox/prototypes");
    expect(getSandboxVisitHref(`${strata}/private-note`)).toBe(strata);
    expect(getSandboxVisitHref("/sandbox/background")).toBe("/sandbox/prototypes/background");
    expect(getSandboxVisitHref("/sandbox/tasks/server")).toBe("/sandbox/tasks/server");
    expect(getSandboxVisitHref("/sandbox/arcadia/my-thread")).toBe("/sandbox/arcadia");
    expect(getSandboxVisitHref("/sandbox/prototypes/code-primitives")).toBeUndefined();
    expect(getSandboxVisitHref("/sandbox/archetype")).toBeUndefined();
    expect(getSandboxVisitHref("/sandbox/platformer")).toBeUndefined();
    expect(getSandboxVisitHref("/sandbox")).toBeUndefined();
  });

  test("cooldown survives a reload, keeps destinations independent and scopes accounts", () => {
    const storage = createStorage();

    expect(recordSandboxVisit(storage, owner, strata, now)).toBe(true);
    expect(recordSandboxVisit(storage, owner, strata, now + 1000)).toBe(false);
    expect(recordSandboxVisit(storage, owner, platform, now + 1000)).toBe(true);
    expect(recordSandboxVisit(storage, owner, strata, now + 5 * 60_000)).toBe(true);

    const visit = parseSandboxVisit(storage.getItem(sandboxVisitStorageKey(owner, strata)));

    expect(visit?.count).toBe(2);
    expect(visit?.lastViewedAt).toBe(now + 5 * 60_000);
    expect(storage.getItem(sandboxVisitStorageKey("another", strata))).toBeNull();
  });

  test("ignores invalid storage and tolerates access failures", () => {
    const storage = createStorage();
    const key = sandboxVisitStorageKey(owner, strata);

    for (const raw of ["broken", "[]", '{"count":0,"lastViewedAt":1,"weight":1}']) {
      expect(parseSandboxVisit(raw)).toBeUndefined();
    }
    storage.setItem(key, "broken");
    expect(recordSandboxVisit(storage, owner, strata, now)).toBe(true);
    expect(parseSandboxVisit(storage.getItem(key))?.count).toBe(1);
    expect(
      recordSandboxVisit(
        {
          ...storage,
          setItem: () => {
            throw new Error("quota exceeded");
          },
        },
        owner,
        platform,
        now
      )
    ).toBe(false);
  });

  test("uses recent frequency, moves stale entries down and keeps the unvisited fallback stable", () => {
    const order = ["unused-b", "stale", "old-favorite", "fresh", "frequent", "unused-a"];
    const visit = (daysAgo: number, weight: number): SandboxVisit => ({
      count: Math.ceil(weight),
      lastViewedAt: now - daysAgo * day,
      weight,
    });
    const visits = new Map([
      ["stale", visit(31, 4)],
      ["old-favorite", visit(21, 4)],
      ["fresh", visit(0, 1)],
      ["frequent", visit(3, 3)],
    ]);

    expect(orderBySandboxVisits(order, (href) => href, visits, now)).toEqual([
      "frequent",
      "fresh",
      "old-favorite",
      "unused-b",
      "unused-a",
      "stale",
    ]);
    expect(orderBySandboxVisits(order, (href) => href, new Map(), now)).toEqual(order);
    visits.set("fresh", visit(3, 3));
    expect(orderBySandboxVisits(order, (href) => href, visits, now).slice(0, 2)).toEqual([
      "fresh",
      "frequent",
    ]);
  });
});
