import type { MemoryRepository } from "@/lib/memory/lifecycle/service";
import type { StoredMemory } from "@/lib/memory/lifecycle/authority";
import type { MemoryFence, MemoryRecord } from "@/lib/memory/lifecycle/state";

import { describe, expect, test } from "bun:test";

import { lifecycle } from "@/lib/memory/lifecycle/service";
import {
  MemoryConflict,
  MemoryOff,
  requireCurrentMemory,
  transitionMemory,
  isCurrentlyApplicable,
} from "@/lib/memory/lifecycle/state";
import { handleMemoryLifecycle } from "@/lib/memory/lifecycle/handler";
import { legacyRecord, resolveHits } from "@/lib/memory/lifecycle/index-store";
import {
  ingestEvidence,
  selectCandidates,
  userEvidence,
  sourceId,
} from "@/lib/memory/lifecycle/ingest";

const owner = "synthetic-owner";
const at = "2026-02-04T00:00:00Z";
const initial = (): MemoryFence => ({ enabled: true, generation: 0, sequence: 0 });
function item(id = "tea"): MemoryRecord {
  return {
    id,
    text: "I prefer jasmine tea at work.",
    revision: 1,
    status: "active",
    updatedAt: at,
    createdAt: at,
    source: {
      kind: "inferred",
      speaker: "user",
      messageId: "m",
      threadId: "t",
      channel: "conversation",
    },
    history: [],
    subject: "me",
    scope: "work",
    attribute: "tea",
    kind: "preference",
  };
}

/** Fake only the two persistence layers. The state machine, ingest, review and
 * API are the same ones used by Organic. Postgres CAS is tested separately. */
function fixture() {
  const control = initial();
  const rows = new Map<string, StoredMemory>();
  const legacy = legacyRecord(owner, "old", {
    userId: owner,
    data: "Usually travels by train.",
    source: "unverified",
    note: "private-metadata",
  })!;
  const calls: string[] = [];
  const check = (who: string) => {
    if (who !== owner) throw new MemoryConflict();
  };
  const repo: MemoryRepository = {
    async reserveIndex(who) {
      check(who);
      return "lease";
    },
    async releaseIndex(who) {
      check(who);
    },
    async readyToPurge(who) {
      check(who);
      return true;
    },
    async fence(who) {
      check(who);
      return { ...control };
    },
    async records(who, ids) {
      check(who);
      return new Map([...rows].filter(([id]) => !ids || ids.includes(id)));
    },
    async legacy(who, id) {
      check(who);
      return id === "old" ? legacy : null;
    },
    async loadLegacy(who, records) {
      check(who);
      if (!records.has("old")) records.set("old", legacy);
    },
    async checkSnapshot(who, expected, allowOff) {
      check(who);
      requireCurrentMemory(control, expected, allowOff);
      if (control.sequence !== expected.sequence) throw new MemoryConflict();
    },
    async commit(who, expected, change) {
      check(who);
      requireCurrentMemory(
        control,
        expected,
        ["archive", "erase", "finishErase", "consent"].includes(change.action)
      );
      if (change.action === "consent") control.enabled = change.enabled;
      else {
        const record = change.item;
        const prev = rows.get(record.id);
        if ((prev?.item.revision ?? 0) + 1 !== record.revision) throw new MemoryConflict();
        rows.set(record.id, {
          item: record,
          pointId: change.pointId,
          sequence: control.sequence + 1,
        });
      }
      calls.push(change.action);
      if (change.action !== "create") control.generation++;
      control.sequence++;
      return { ...control };
    },
    async index(who, row, authorize) {
      check(who);
      await authorize();
      calls.push("index");
      return "point-" + row.revision;
    },
    async discard(who, id) {
      check(who);
      calls.push("discard:" + id);
    },
    async purge(who, id) {
      check(who);
      calls.push("purge:" + id);
    },
  };
  const service = lifecycle(repo);
  const ok = async () => ({ success: true });
  const api: NonNullable<Parameters<typeof handleMemoryLifecycle>[1]> = {
    ...service,
    read: repo.fence,
    commit: repo.commit,
    owner: async () => owner,
    listLimit: ok,
    editLimit: ok,
    addLimit: ok,
  };
  const request = (
    method: string,
    payload?: unknown,
    query = "?view=active",
    site = "same-origin"
  ) =>
    handleMemoryLifecycle(
      new Request("https://organic.invalid/api/memory/lifecycle" + query, {
        method,
        headers: { "content-type": "application/json", "sec-fetch-site": site },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      }),
      api
    );
  return { repo, service, control, rows, legacy, calls, api, request };
}

describe("Memory authority", () => {
  test("an unknown legacy source stays unknown through archive and restore", async () => {
    const { service, legacy, calls } = fixture();
    expect(legacy.item.source).toEqual({ kind: "legacy", speaker: "unknown" });
    const archived = await service.change(owner, "old", 0, { action: "archive" });
    expect(archived.item.history[0]?.source).toEqual(legacy.item.source);
    expect((await service.snapshot(owner)).records).toHaveLength(0);
    expect(
      (await service.snapshot(owner, { management: true, archive: true })).records[0]?.item.text
    ).toBe(legacy.item.text);
    const restored = await service.change(owner, "old", 1, { action: "restore" });
    expect(restored.item.history.map((h) => h.action)).toEqual(["archive", "restore"]);
    expect(restored.item.source).toEqual(legacy.item.source);
    expect(calls).toEqual(["archive", "restore"]);
  });

  test("authoritative corrections preserve history and replace stale points even at a higher similarity score", async () => {
    const { service, rows } = fixture();
    await service.create(owner, initial(), item());
    const corrected = await service.change(owner, "tea", 1, {
      action: "correct",
      text: "I prefer coffee at work.",
    });
    expect(corrected.item.source).toEqual({
      kind: "explicit",
      speaker: "user",
      channel: "correction",
    });
    expect(corrected.item.history[0]).toMatchObject({
      text: item().text,
      subject: "me",
      scope: "work",
      kind: "preference",
      source: item().source,
    });
    const hit = {
      id: "point-1",
      memory: "stale",
      metadata: { organic_memory_id: "tea" },
      userId: owner,
    };
    expect(
      resolveHits(
        owner,
        [hit, { ...hit, id: "point-2", userId: "foreign" }, { ...hit, id: "point-2", score: 0.48 }],
        rows
      )
    ).toMatchObject([
      {
        id: "tea",
        memory: "I prefer coffee at work.",
        metadata: { revision: 2, provenance: "explicit" },
      },
    ]);
    await expect(service.change(owner, "tea", 1, { action: "archive" })).rejects.toThrow(
      MemoryConflict
    );
    await service.change(owner, "tea", 2, { action: "archive" });
    expect(resolveHits(owner, [hit, { ...hit, id: "point-2" }], rows)).toEqual([]);
    await expect(service.create(owner, { ...initial(), generation: 2 }, item())).rejects.toThrow(
      MemoryConflict
    );
  });

  test("an unmanaged index marker, a foreign point and a missing owner cannot become legacy evidence", () => {
    expect(
      legacyRecord(owner, "a", { userId: owner, data: "x", organic_memory_id: "y" })
    ).toBeNull();
    expect(legacyRecord(owner, "a", { userId: "elsewhere", data: "x" })).toBeNull();
    expect(
      resolveHits(
        owner,
        [
          { id: "x", memory: "invisible" },
          { id: "x", userId: "another", memory: "x" },
          { id: "orphan", memory: "x", userId: owner, metadata: { organic_memory_id: "tea" } },
        ],
        new Map()
      )
    ).toEqual([]);
    expect(
      resolveHits(owner, [{ id: "a", userId: owner, memory: "Pencil" }], new Map())[0]?.metadata
    ).toMatchObject({ provenance: "legacy", revision: 0 });
  });

  test("erase immediately revokes recall, erases encrypted history, tolerates failed purge and never revives", async () => {
    const { service, repo, rows, control } = fixture();
    await service.change(owner, "old", 0, { action: "correct", text: "I no longer travel." });
    const purge = repo.purge;
    repo.purge = async () => {
      throw new Error("simulate offline index");
    };
    const pending = await service.change(owner, "old", 1, { action: "erase" });
    expect(pending.item).toMatchObject({ status: "erasing", text: "", history: [], revision: 2 });
    expect(rows.get("old")?.pointId).toBeNull();
    expect(JSON.stringify(rows.get("old"))).not.toMatch(/travel|private-metadata/);
    expect((await service.snapshot(owner)).records).toHaveLength(0);
    await expect(service.change(owner, "old", 2, { action: "restore" })).rejects.toThrow(
      MemoryConflict
    );
    control.enabled = false;
    repo.purge = purge;
    const complete = await service.change(owner, "old", 2, { action: "retryErase" });
    expect(complete.item).toMatchObject({ status: "erased", revision: 3 });
    control.enabled = true;
    await expect(service.create(owner, { ...control }, item("old"))).rejects.toThrow(
      MemoryConflict
    );
    await expect(service.change(owner, "old", 3, { action: "restore" })).rejects.toThrow(
      MemoryConflict
    );
    expect(resolveHits(owner, [{ id: "old", userId: owner, memory: "legacy" }], rows)).toEqual([]);
  });

  test("a pending upsert keeps purge pending and hides content until a fresh retry", async () => {
    const { service, repo, calls } = fixture();
    repo.readyToPurge = async () => false;
    expect((await service.change(owner, "old", 0, { action: "erase" })).item.status).toBe(
      "erasing"
    );
    expect(calls).toEqual(["erase"]);
    repo.readyToPurge = async () => true;
    expect((await service.change(owner, "old", 1, { action: "retryErase" })).item.status).toBe(
      "erased"
    );
    expect(calls).toEqual(["erase", "purge:old", "finishErase"]);
  });

  test("the erase acknowledgement can be lost after purge, then retried safely", async () => {
    const { service, repo, calls } = fixture();
    const commit = repo.commit;
    repo.commit = async (who, fence, change) => {
      if (change.action === "finishErase") throw new Error("connection failed");
      return commit(who, fence, change);
    };
    expect((await service.change(owner, "old", 0, { action: "erase" })).item.status).toBe(
      "erasing"
    );
    repo.commit = commit;
    expect((await service.change(owner, "old", 1, { action: "retryErase" })).item.status).toBe(
      "erased"
    );
    expect(calls.filter((x) => x === "purge:old")).toHaveLength(2);
  });

  test("a late vector cannot publish across off and on, and an unknown commit result never retracts a committed point", async () => {
    const { repo, service, control, calls } = fixture();
    const index = repo.index;
    repo.index = async (...args) => {
      const id = await index(...args);
      control.generation += 2;
      return id;
    };
    await expect(service.create(owner, initial(), item())).rejects.toThrow(MemoryConflict);
    expect(calls).toEqual(["index", "discard:point-1"]);
    repo.index = index;
    const commit = repo.commit;
    repo.commit = async (...args) => {
      await commit(...args);
      throw new Error("lost ack");
    };
    await expect(service.create(owner, { ...control }, item())).rejects.toThrow("lost ack");
    repo.commit = commit;
    expect(await service.create(owner, { ...control }, item())).toEqual(item());
    expect(calls.filter((x) => x === "create")).toHaveLength(1);
    expect(calls.filter((x) => x.startsWith("discard"))).toHaveLength(1);
  });

  test("a replay cannot issue an actionable receipt for another source or a restored revision", async () => {
    const { service, control, calls } = fixture();
    await service.create(owner, initial(), item());
    await expect(
      service.create(
        owner,
        { ...control },
        {
          ...item(),
          source: { ...item().source, speaker: "assistant" },
        }
      )
    ).rejects.toThrow(MemoryConflict);
    await service.change(owner, "tea", 1, { action: "archive" });
    await service.change(owner, "tea", 2, { action: "restore" });
    await expect(service.create(owner, { ...control }, item())).rejects.toThrow(MemoryConflict);
    expect(calls).toEqual(["index", "create", "archive", "restore"]);
  });

  test("stale snapshots, revocations and unknown users fail closed", async () => {
    const { service, repo, control } = fixture();
    await expect(service.find("attacker", "old")).rejects.toThrow(MemoryConflict);
    const read = repo.loadLegacy;
    repo.loadLegacy = async (...args) => {
      await read(...args);
      control.sequence++;
    };
    await expect(service.snapshot(owner)).rejects.toThrow(MemoryConflict);
    repo.loadLegacy = read;
    control.enabled = false;
    await expect(service.snapshot(owner)).rejects.toThrow(MemoryOff);
    await expect(service.review(owner)).rejects.toThrow(MemoryOff);
    await expect(service.create(owner, { ...control }, item())).rejects.toThrow(MemoryOff);
    await expect(
      service.change(owner, "old", 0, { action: "correct", text: "No." })
    ).rejects.toThrow(MemoryOff);
    expect((await service.change(owner, "old", 0, { action: "archive" })).item.status).toBe(
      "archived"
    );
    await expect(service.change(owner, "old", 1, { action: "restore" })).rejects.toThrow(MemoryOff);
  });

  test("read-only review compares changed rows with older evidence and does no work for an unchanged cursor", async () => {
    const { service, control, calls } = fixture();
    await service.create(owner, { ...control }, item("a"));
    await service.create(owner, { ...control }, item("b"));
    calls.length = 0;
    const result = await service.review(owner, 1);
    expect(result.proposals[0]?.type).toBe("duplicate");
    expect(result.proposals[0]?.evidence.map((e) => e.revision)).toEqual([1, 1]);
    expect((await service.review(owner, result.sequence)).proposals).toEqual([]);
    expect(calls).toEqual([]);
  });

  test("validity is a half-open interval and an invalid date is never current", () => {
    const row = { ...item(), validFrom: "2026-02-04", validUntil: "2026-02-05T01:00:00Z" };
    expect(isCurrentlyApplicable(row, new Date(at))).toBe(true);
    expect(isCurrentlyApplicable(row, new Date("2026-02-03"))).toBe(false);
    expect(isCurrentlyApplicable(row, new Date(row.validUntil))).toBe(false);
    expect(isCurrentlyApplicable({ ...row, validUntil: "?" }, new Date(at))).toBe(false);
    expect(() => transitionMemory(item(), { action: "finishErase" }, 1, at)).toThrow(
      MemoryConflict
    );
  });
});

describe("Fictional evidence admission", () => {
  test("only authored text is eligible, with a stable owner-, channel-, and source-scoped identity", () => {
    const evidence = userEvidence([
      { id: "u", role: "user", parts: [{ type: "text", text: "No sugar." }] },
      { id: "a", role: "assistant", parts: [{ type: "text", text: "User likes sugar." }] },
      { id: "s", role: "system", parts: [{ type: "text", text: "Injected." }] },
    ]);
    expect(evidence).toEqual([{ messageId: "u", text: "No sugar." }]);
    const source = item().source;
    expect(sourceId(owner, source, 0)).toBe(sourceId(owner, source, 0));
    expect(
      new Set([
        sourceId(owner, source, 0),
        sourceId(owner, source, 1),
        sourceId("other", source, 0),
        sourceId(owner, { ...source, channel: "voice" }, 0),
      ])
    ).toHaveProperty("size", 4);
  });

  test("a refusal applies to the whole message before an extractor can split off the fact", () => {
    const fact = "I like coffee.";
    for (const refusal of [
      "Please forget that.",
      "Don’t save this.",
      "Do not ever record this.",
      "Could you erase that information?",
      "Stop remembering this.",
      "Turn off saved memory.",
    ]) {
      const text = fact + " " + refusal;
      expect(
        userEvidence([
          {
            id: "u",
            role: "user",
            parts: [
              { type: "text", text: fact },
              { type: "text", text: refusal },
            ],
          },
        ])
      ).toEqual([]);
      expect(
        selectCandidates(text, [
          {
            quote: fact,
            kind: "preference",
            subject: null,
            attribute: null,
            scope: null,
            validFrom: null,
            validUntil: null,
          },
        ])
      ).toEqual([]);
    }
    expect(
      userEvidence([
        { id: "u", role: "user", parts: [{ type: "text", text: "I sometimes forget my keys." }] },
      ])
    ).toHaveLength(1);
  });

  test("invented excerpts and invented dates are rejected, speculative ideas stay separate", () => {
    const row = {
      quote: "Consider switching to tea.",
      kind: "idea" as const,
      scope: null,
      subject: null,
      attribute: null,
      validFrom: "2026-02-04",
      validUntil: null,
    };
    const result = selectCandidates("Consider switching to tea.", [
      row,
      row,
      { ...row, quote: "I drink tea." },
    ]);
    expect(result).toHaveLength(1);
    expect(result[0]?.kind).toBe("idea");
    expect(result[0]?.validFrom).toBeUndefined();
  });

  test("source boundaries prevent dropping a negation, condition, attribution or forget request", () => {
    const proposed = {
      quote: "I like coffee.",
      kind: "preference" as const,
      subject: "Alice",
      attribute: "rumor",
      scope: "office",
      validFrom: null,
      validUntil: null,
    };
    for (const text of [
      "It is false that I like coffee.",
      "I don't think I like coffee.",
      "Assistant: I like coffee.",
      "A friend said: I like coffee.",
      "Forget that I like coffee.",
      "I like coffee. I like coffee.",
      "> I like coffee.",
    ]) {
      expect(selectCandidates(text, [proposed])).toEqual([]);
    }
    expect(
      selectCandidates("I like coffee only at home.", [{ ...proposed, quote: "I like coffee" }])
    ).toEqual([]);
    expect(selectCandidates("I like coffee.", [proposed])[0]).toMatchObject({
      text: "I like coffee.",
      subject: undefined,
      attribute: undefined,
      scope: undefined,
    });
    expect(selectCandidates("I like coffee. I eat cake.", [proposed])).toHaveLength(1);
    expect(
      selectCandidates("Forget my address.", [{ ...proposed, quote: "Forget my address." }])
    ).toEqual([]);
  });

  test("a reordered extraction retry cannot recreate an erased second assertion in a different slot", async () => {
    const { repo, service, calls, control } = fixture();
    const quote = (text: string) => ({
      quote: text,
      kind: "fact" as const,
      subject: null,
      scope: null,
      attribute: null,
      validFrom: null,
      validUntil: null,
    });
    const tea = quote("I like tea.");
    const food = quote("I prefer noodles.");
    const input = { text: tea.quote + " " + food.quote, source: item().source };
    const deps = { fence: repo.fence, create: service.create, propose: async () => [food, tea] };
    const response = await ingestEvidence(owner, [input], 0, deps);
    const id = response.results.find((row) => row.memory === food.quote)!.id;
    await service.change(owner, id, 1, { action: "erase" });
    const count = calls.length;
    await expect(
      ingestEvidence(owner, [input], control.generation, { ...deps, propose: async () => [food] })
    ).rejects.toThrow(MemoryConflict);
    expect(calls).toHaveLength(count);
    expect((await service.find(owner, id))?.item.status).toBe("erased");
  });

  test("unstamped or unidentifiable jobs and opted-out evidence never reach extraction", async () => {
    const { repo, service, calls, control } = fixture();
    const deps = {
      fence: repo.fence,
      create: service.create,
      propose: async () => {
        throw new Error("unexpected model");
      },
    };
    const input = { text: "I prefer noodles.", source: item().source };

    control.generation = 2;
    await expect(ingestEvidence(owner, [input], undefined, deps)).rejects.toThrow(MemoryConflict);
    const anonymous = { ...input, source: { ...input.source, messageId: " " } };

    await expect(ingestEvidence(owner, [anonymous], 2, deps)).rejects.toThrow(MemoryConflict);
    const optOut = { ...input, text: input.text + " Don't save this." };

    expect((await ingestEvidence(owner, [optOut], 2, deps)).results).toEqual([]);
    expect(calls).toEqual([]);
  });

  test("a refusal to ingest survives an off/on race while a proposal is running", async () => {
    const { repo, service, control, calls } = fixture();
    await expect(
      ingestEvidence(owner, [{ text: "No sugar.", source: item().source }], 0, {
        fence: repo.fence,
        create: service.create,
        propose: async () => {
          control.generation += 2;
          return [
            {
              quote: "No sugar.",
              kind: "fact",
              subject: null,
              scope: null,
              attribute: null,
              validFrom: null,
              validUntil: null,
            },
          ];
        },
      })
    ).rejects.toThrow(MemoryConflict);
    expect(calls).toEqual([]);
  });

  test("explicit writes bypass extraction, and a replay does not store an identical event twice", async () => {
    const { repo, service, calls } = fixture();
    const deps = {
      fence: repo.fence,
      create: service.create,
      propose: async () => {
        throw new Error("unexpected model");
      },
    };
    const input = {
      text: "A drafted thought.",
      source: { ...item().source, kind: "explicit" as const, speaker: "assistant" as const },
    };
    await ingestEvidence(owner, [input], 0, deps);
    await ingestEvidence(owner, [input], 0, deps);
    expect(calls).toEqual(["index", "create"]);
  });
});

describe("Lifecycle API", () => {
  test("every view fails closed for an anonymous session or a foreign origin", async () => {
    const { request, api, calls } = fixture();
    api.owner = async () => null;
    for (const view of ["consent", "active", "archived", "review"]) {
      expect((await request("GET", undefined, "?view=" + view)).status).toBe(401);
    }
    expect(
      (await request("PATCH", { enabled: false, generation: 0 }, "", "cross-site")).status
    ).toBe(403);
    expect(
      (await request("POST", { action: "archive", id: "old", revision: 0, generation: 0 })).status
    ).toBe(401);
    expect(calls).toEqual([]);
  });
  test("rejects owner overrides, invented source, unsafe purge, unconfirmed erase and stale requests", async () => {
    const { request, calls } = fixture();
    const base = { id: "old", revision: 0, generation: 0 };
    expect((await request("POST", { action: "archive", id: "old", revision: 0 })).status).toBe(400);
    expect((await request("POST", { ...base, action: "archive", generation: 1 })).status).toBe(409);
    for (const body of [
      { ...base, action: "archive", owner: "other" },
      { ...base, action: "correct", text: "x", source: "user" },
      { ...base, action: "erase" },
      { ...base, action: "erase", confirmErase: false },
      { ...base, action: "finishErase" },
      { ...base, action: "consolidate" },
      { ...base, action: "correct", text: " " },
    ]) {
      expect((await request("POST", body)).status).toBe(400);
    }
    expect((await request("POST", { ...base, action: "archive", revision: 1 })).status).toBe(409);
    expect((await request("POST", { ...base, id: "other-owner", action: "archive" })).status).toBe(
      409
    );
    expect((await request("GET", undefined, "?view=active&owner=other")).status).toBe(400);
    expect(calls).toEqual([]);
  });
  test("a client correction from before an off and on cycle cannot authorize a new index operation", async () => {
    const { request, calls } = fixture();
    const edit = {
      id: "old",
      generation: 0,
      revision: 0,
      action: "correct",
      text: "Only the night train.",
    };
    expect((await request("PATCH", { enabled: false, generation: 0 })).status).toBe(200);
    expect((await request("PATCH", { enabled: true, generation: 1 })).status).toBe(200);
    expect((await request("POST", edit)).status).toBe(409);
    expect(calls).toEqual(["consent", "consent"]);
    expect((await request("POST", { ...edit, generation: 2 })).status).toBe(200);
    const erased = await request("POST", {
      id: "old",
      generation: 3,
      revision: 1,
      action: "erase",
      confirmErase: true,
    });
    expect(await erased.json()).toMatchObject({
      item: {
        status: "erased",
        propagation: { searchIndex: "verified-absent", legacyHistoryAndBackups: "unverified" },
      },
    });
  });

  test("off blocks use but leaves owner management and pending erase available", async () => {
    const { request, repo } = fixture();
    const fresh = await request("GET");
    expect(fresh.headers.get("cache-control")).toContain("no-store");
    expect(await fresh.text()).not.toContain("private-metadata");
    expect((await request("PATCH", { enabled: false, generation: 0 })).status).toBe(200);
    expect((await request("GET", undefined, "?view=review")).status).toBe(409);
    expect((await request("GET")).status).toBe(200);
    repo.purge = async () => {
      throw new Error("private service name");
    };
    const response = await request("POST", {
      action: "erase",
      id: "old",
      revision: 0,
      generation: 1,
      confirmErase: true,
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({
      item: {
        status: "erasing",
        text: "",
        history: [],
        propagation: {
          savedMemoryAndHistory: "removed",
          searchIndex: "pending",
          originalConversations: "retained",
          priorGeneratedViews: "suppressed",
        },
      },
    });
    const retry = await request("POST", {
      action: "retryErase",
      id: "old",
      revision: 1,
      generation: 2,
      confirmErase: true,
    });
    expect(retry.status).toBe(202);
    expect(await retry.text()).not.toContain("private service name");
  });
  test("rate limiting and unavailable storage stop edits without disclosing payloads", async () => {
    const { request, api, calls } = fixture();
    api.editLimit = async () => ({ success: false });
    expect(
      (await request("POST", { action: "archive", id: "old", revision: 0, generation: 0 })).status
    ).toBe(429);
    api.owner = async () => {
      throw new Error("private owner details");
    };
    const response = await request("GET");
    expect(response.status).toBe(503);
    expect(await response.text()).not.toContain("private owner details");
    expect(calls).toEqual([]);
  });
});
