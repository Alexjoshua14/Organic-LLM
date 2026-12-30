import type { QdrantClient } from "@qdrant/js-client-rest";
import type { StoredMemory } from "@/lib/memory/lifecycle/authority";
import type { MemoryRepository } from "@/lib/memory/lifecycle/service";

import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { Memory } from "mem0ai/oss";

import * as qdrant from "@/config/memory-qdrant-client";
import * as encryption from "@/lib/crypto/memory-encryption";
import * as authority from "@/lib/memory/lifecycle/authority";
import {
  discardCandidate,
  hydrateLegacyHits,
  legacyRecord,
  loadLegacy,
  logicalId,
  purgeIndex,
  readLegacy,
  resolveHits,
  searchIds,
  toMemoryItem,
} from "@/lib/memory/lifecycle/index-store";
import { lifecycle, memoryRepository } from "@/lib/memory/lifecycle/service";
import { MemoryConflict, erasedRecord } from "@/lib/memory/lifecycle/state";
import { chunkMemoryText, v2ChunkPointId } from "@/lib/memory/migrate-memories-v2-helpers";

const owner = "fictional-owner";
const other = "fictional-neighbor";
const source = "e45b61b7-c452-43b8-b47c-9fefdf14d31e";
const id = "v2:" + source;
const at = "2025-09-01T00:00:00.000Z";
const fullText = Array.from(
  { length: 100 },
  (_, index) => `Fictional field log ${index}. The lunar tram stops here every Wednesday.`
).join("\n");

type Point = { id: string | number; payload: Record<string, unknown> };
type Condition = {
  key?: string;
  match?: { value?: unknown; any?: unknown[] };
  has_id?: (string | number)[];
  is_empty?: { key: string };
  must?: Condition[];
  should?: Condition[];
  must_not?: Condition[];
};
function matches(point: Point, filter: Condition): boolean {
  if (filter.has_id) return filter.has_id.includes(point.id);
  if (filter.is_empty) return point.payload[filter.is_empty.key] == null;
  if (filter.key) {
    const value = point.payload[filter.key];
    return filter.match?.any?.includes(value) ?? filter.match?.value === value;
  }
  return (
    (filter.must?.every((c) => matches(point, c)) ?? true) &&
    (filter.should?.some((c) => matches(point, c)) ?? true) &&
    !(filter.must_not?.some((c) => matches(point, c)) ?? false)
  );
}
function migrated(text = fullText, original = source, userId = owner): Point[] {
  const pieces = chunkMemoryText(text);
  return pieces.map((data, chunkIndex) => ({
    id: v2ChunkPointId(original, chunkIndex),
    payload: {
      userId,
      data,
      sourceMemoryId: original,
      chunkIndex,
      chunkCount: pieces.length,
      createdAt: at,
      updatedAt: new Date(Date.parse(at) + chunkIndex).toISOString(),
      hash: createHash("md5").update(data).digest("hex"),
      embeddingModel: "nomic-embed-text",
      migratedFromCollection: "memories",
    },
  }));
}
const direct = (
  key: string | number = source,
  data = "A separate direct record.",
  userId = owner
): Point => ({ id: key, payload: { data, userId, createdAt: at } });
const marker = (link = id, userId = owner): Point => ({
  id: crypto.randomUUID(),
  payload: { userId, data: "", organic_memory_id: link, reference_count: 0 },
});
function hit(point: Point, score = 0.7) {
  const { userId, data, ...metadata } = point.payload;
  return { userId: String(userId), id: String(point.id), memory: String(data), metadata, score };
}

// A minimal evaluator for the nested exact filters the production adapter sends. Every query,
// including retry and verification, must bind the owner and the production collection.
function vectorFixture() {
  let rows: Point[] = [];
  const behavior = { loseAck: false, partial: false, repeatCursor: false, limit: 2 };
  const check = (collection: string, filter: Condition) => {
    if (collection !== "memories_v2") throw new Error("Unexpected collection");
    if (!filter.must?.some((c) => c.key === "userId" && c.match?.value === owner))
      throw new Error("Missing exact owner");
    if (JSON.stringify(filter).match(/"has_id":\[[^\]]*"v2:/))
      throw new Error("Synthetic id used as Qdrant point");
  };
  const scroll = mock(
    async (
      collection: string,
      opts: {
        filter: Condition;
        limit: number;
        offset?: number;
        with_payload: boolean;
        with_vector: boolean;
      }
    ) => {
      check(collection, opts.filter);
      if (opts.with_vector) throw new Error("Unexpected vector load");
      const matching = rows.filter((row) => matches(row, opts.filter));
      const offset = opts.offset ?? 0;
      const end = offset + Math.min(opts.limit, behavior.limit);
      return {
        points: matching.slice(offset, end),
        next_page_offset: behavior.repeatCursor ? 1 : end < matching.length ? end : null,
      };
    }
  );
  const remove = mock(async (collection: string, opts: { filter: Condition; wait: boolean }) => {
    check(collection, opts.filter);
    if (!opts.wait) throw new Error("Deletion did not wait");
    let removed = false;
    rows = rows.filter((row) => {
      if (!matches(row, opts.filter) || (behavior.partial && removed)) return true;
      removed = true;
      return false;
    });
    if (behavior.loseAck) throw new Error("Reply lost");
    return {};
  });
  const client = { scroll, delete: remove } as unknown as QdrantClient;
  return {
    client,
    scroll,
    remove,
    behavior,
    get rows() {
      return rows;
    },
    set rows(next: Point[]) {
      rows = next;
    },
  };
}

let db: ReturnType<typeof vectorFixture>;
const restores: (() => void)[] = [];
beforeEach(() => {
  db = vectorFixture();
  const spy = spyOn(qdrant, "getMemoryQdrantClient").mockReturnValue(db.client);
  restores.push(() => spy.mockRestore());
});
afterEach(() => {
  for (const restore of restores.splice(0).reverse()) restore();
});

function serviceFixture() {
  const rows = new Map<string, StoredMemory>();
  const fence = { enabled: true, generation: 0, sequence: 0 };
  const repo: MemoryRepository = {
    ...memoryRepository,
    async fence() {
      return { ...fence };
    },
    async records(_who, ids) {
      return new Map([...rows].filter(([key]) => !ids || ids.includes(key)));
    },
    async commit(_who, expected, change) {
      if (change.action === "consent" || expected.generation !== fence.generation)
        throw new MemoryConflict();
      ++fence.sequence;
      ++fence.generation;
      rows.set(change.item.id, {
        item: change.item,
        pointId: change.pointId,
        sequence: fence.sequence,
      });
      return { ...fence };
    },
    async checkSnapshot() {},
    async reserveIndex() {
      return crypto.randomUUID();
    },
    async releaseIndex() {},
    async readyToPurge() {
      return true;
    },
    async index(_who, item, authorize) {
      await authorize();
      const candidate = marker(item.id);
      db.rows.push(candidate);
      return String(candidate.id);
    },
  };
  return { rows, service: lifecycle(repo) };
}

describe("Legacy source identity", () => {
  test("all pages reconstruct one ordered history and keep a colliding direct point separate", async () => {
    const chunks = migrated();
    expect(chunks.length).toBeGreaterThan(3);
    db.rows = [
      ...chunks.toReversed(),
      direct(),
      direct(17),
      ...migrated("Foreign", "foreign", other),
      marker(),
    ];
    const rows = new Map<string, StoredMemory>();
    await loadLegacy(owner, rows);
    expect(rows.size).toBe(3);
    expect(rows.get(id)).toMatchObject({
      pointId: id,
      sequence: 0,
      item: {
        id,
        text: fullText,
        source: { kind: "legacy", speaker: "unknown" },
        revision: 0,
        metadata: {
          sourceMemoryId: source,
          chunkCount: chunks.length,
          migratedFromCollection: "memories",
        },
      },
    });
    expect(rows.get(source)?.item.text).toBe("A separate direct record.");
    expect(await readLegacy(owner, id)).toEqual(rows.get(id)!);
    expect((await readLegacy(owner, "17"))?.item.id).toBe("17");
    expect(await readLegacy(owner, String(chunks[1].id))).toBeNull();
    expect(db.remove).not.toHaveBeenCalled();
    expect(db.scroll.mock.calls.length).toBeGreaterThan(3);
  });

  test("preserves deliberate repeated passages beyond the migration overlap", async () => {
    const text = "Aa".repeat(1625) + "! " + "Aa".repeat(750);
    db.rows = migrated(text).toReversed();
    expect((await readLegacy(owner, id))?.item.text).toBe(text);
  });

  test("decrypts each slice before checking its checksum, including a single manual injection", async () => {
    const [slice] = migrated("The monorail is blue.");
    const decrypt = spyOn(encryption, "decryptMemory").mockReturnValue(String(slice.payload.data));
    restores.push(() => decrypt.mockRestore());
    slice.payload.data = "v1:k1:mock:mock:mock";
    slice.payload.migratedFromCollection = "manual-inject";
    db.rows = [slice];
    const row = await readLegacy(owner, id);
    expect(decrypt).toHaveBeenCalledTimes(1);
    expect(row?.item.text).toBe("The monorail is blue.");
    expect(row?.item.source).toEqual({ kind: "legacy", speaker: "unknown" });
    expect(row?.item.metadata?.migratedFromCollection).toBe("manual-inject");
  });

  test("a torn, inconsistent, spoofed or corrupt group is neither visible nor deletable", async () => {
    const broken: ((points: Point[]) => void)[] = [
      (points) => {
        points.splice(1, 1);
      },
      (points) => {
        points.push({ ...points[1] });
      },
      (points) => {
        points[0].payload.chunkIndex = -1;
      },
      (points) => {
        points[1].payload.chunkCount = Number.MAX_SAFE_INTEGER;
      },
      (points) => {
        points[1].payload.chunkIndex = "1";
      },
      (points) => {
        points[1].payload.migratedFromCollection = "other-origin";
      },
      (points) => {
        points[1].payload.hash = "broken";
      },
      (points) => {
        points[1].payload.data = "";
      },
      (points) => {
        points[1].payload.organic_memory_id = id;
      },
      (points) => {
        points[1].id = crypto.randomUUID();
      },
      (points) => {
        points[1].payload.userId = other;
      },
      (points) => {
        delete points[0].payload.sourceMemoryId;
      },
    ];
    for (const breakIt of broken) {
      const points = migrated();
      breakIt(points);
      db.rows = [...points, direct()];
      const rows = new Map<string, StoredMemory>();
      await loadLegacy(owner, rows);
      expect([...rows.keys()]).toEqual([source]);
      expect(await readLegacy(owner, id)).toBeNull();
      await expect(purgeIndex(owner, id)).rejects.toThrow();
    }
    expect(db.remove).not.toHaveBeenCalled();
  });

  test("a repeated scroll cursor fails before any partial source is published or purged", async () => {
    db.rows = migrated();
    db.behavior.repeatCursor = true;
    const records = new Map<string, StoredMemory>();
    await expect(loadLegacy(owner, records)).rejects.toThrow("Incomplete memory list");
    expect(records.has(id)).toBe(false);
    await expect(purgeIndex(owner, id)).rejects.toThrow();
    expect(db.remove).not.toHaveBeenCalled();
  });

  test("individual IDs, forged aliases, stripped metadata and orphan markers cannot expose a fragment", async () => {
    const slice = migrated()[0];
    const real = hit(slice);
    expect(logicalId(real)).toBe(id);
    expect(legacyRecord(owner, real.id, slice.payload)).toBeNull();
    expect(legacyRecord(owner, real.id, { userId: owner, data: "stripped" })).toBeNull();
    const attempts = [
      real,
      { ...real, metadata: {} },
      { ...real, id: crypto.randomUUID() },
      { ...real, metadata: { ...real.metadata, sourceMemoryId: "different" } },
      { ...real, metadata: { organic_memory_id: id } },
      { ...real, id, metadata: {} },
      { ...real, userId: other },
      hit(marker()),
    ];
    expect(resolveHits(owner, attempts, new Map())).toEqual([]);
    expect(searchIds(owner, [{ ...real, userId: other }])).toEqual([]);
    expect(await readLegacy(owner, real.id)).toBeNull();
    await expect(purgeIndex(owner, real.id)).rejects.toThrow();
    expect(db.scroll).not.toHaveBeenCalled();
    db.rows = [{ id: real.id, payload: { userId: owner, data: "stripped" } }];
    await expect(purgeIndex(owner, id)).rejects.toThrow();
    expect(db.remove).not.toHaveBeenCalled();
  });

  test("read-only review, archive, restore, correction and erase all use the same source", async () => {
    const chunks = migrated();
    const { service, rows } = serviceFixture();
    db.rows = [...chunks, direct(source, fullText)];
    const review = await service.review(owner);
    expect(review.groupsConsidered).toBe(1);
    expect(new Set(review.proposals[0]?.memoryIds)).toEqual(new Set([id, source]));
    expect(
      review.proposals[0]?.evidence.every(
        (e) => e.source.kind === "legacy" && e.source.speaker === "unknown"
      )
    ).toBe(true);
    expect(rows.size).toBe(0);
    await expect(
      service.change(owner, String(chunks[0].id), 0, { action: "erase" })
    ).rejects.toThrow(MemoryConflict);
    const archived = await service.change(owner, id, 0, { action: "archive" });
    expect(archived.item.history[0].text).toBe(fullText);
    expect((await service.snapshot(owner)).records.map((row) => row.item.id)).toEqual([source]);
    const hits = chunks.map((c, i) => hit(c, i / 10));
    expect(resolveHits(owner, hits, rows)).toEqual([]);
    const restored = await service.change(owner, id, 1, { action: "restore" });
    expect(restored.item.text).toBe(fullText);
    expect(resolveHits(owner, hits, rows)).toMatchObject([
      {
        id,
        memory: fullText,
        score: (chunks.length - 1) / 10,
        metadata: { revision: 2, speaker: "unknown" },
      },
    ]);
    const removed = db.rows.shift()!;
    expect(resolveHits(owner, hits, await hydrateLegacyHits(owner, [id], rows))).toEqual([]);
    db.rows.push(removed);
    const corrected = await service.change(owner, id, 2, {
      action: "correct",
      text: "The orbital tram is retired.",
    });
    expect(corrected.item.history.map((h) => h.text)).toEqual([fullText, fullText, fullText]);
    expect(corrected.item.history[2]?.source).toEqual({ kind: "legacy", speaker: "unknown" });
    expect(resolveHits(owner, hits, rows)).toEqual([]);
    expect(resolveHits(owner, [...hits, hit(db.rows.at(-1)!, 0.2)], rows)).toMatchObject([
      {
        id,
        memory: "The orbital tram is retired.",
        score: 0.2,
        metadata: { revision: 3, provenance: "explicit", speaker: "user", source: "correction" },
      },
    ]);
    const erased = await service.change(owner, id, 3, { action: "erase" });
    expect(erased.item.status).toBe("erased");
    expect(db.rows).toEqual([direct(source, fullText)]);
    expect(resolveHits(owner, hits, rows)).toEqual([]);
    expect(rows.get(id)?.item.history).toEqual([]);
    expect((await service.snapshot(owner)).records.map((row) => row.item.id)).toEqual([source]);
  });

  test("authority fields survive projection, arbitrary legacy attribution and invented qualifiers do not", () => {
    const row = legacyRecord(owner, source, {
      userId: owner,
      data: "Fiction",
      source: "user",
      speaker: "user",
      provenance: "explicit",
      scope: "invented",
    })!;
    expect(toMemoryItem(row.item).metadata).toEqual({
      reference_count: 0,
      revision: 0,
      speaker: "unknown",
      provenance: "legacy",
    });
    const item = toMemoryItem({
      ...row.item,
      source: { kind: "inferred", speaker: "user", channel: "conversation" },
      subject: "Ellis",
      attribute: "tea",
      validFrom: at,
      validUntil: "2027-01-01",
      kind: "idea",
    });
    expect(item.metadata).toMatchObject({
      source: "conversation",
      provenance: "inferred",
      speaker: "user",
      subject: "Ellis",
      attribute: "tea",
      validFrom: at,
      validUntil: "2027-01-01",
      kind: "idea",
    });
    expect(item.metadata).not.toHaveProperty("scope");
  });
});

describe("Owner-scoped purge", () => {
  test("removes only verified slices and linked markers, then succeeds after a lost acknowledgment", async () => {
    const keep = [
      direct(),
      direct(18),
      marker("other-logical"),
      marker(id, other),
      ...migrated("Another source.", "other"),
      ...migrated("Foreign", "foreign", other),
    ];
    db.rows = [...keep, ...migrated(), marker(), marker()];
    db.behavior.loseAck = true;
    await expect(purgeIndex(owner, id)).rejects.toThrow("Reply lost");
    expect(db.rows).toEqual(keep);
    db.behavior.loseAck = false;
    await purgeIndex(owner, id);
    expect(db.remove).toHaveBeenCalledTimes(1);
    await purgeIndex(owner, source);
    expect(db.rows).toEqual(keep.slice(1));
    expect(db.remove).toHaveBeenCalledTimes(2);
  });

  test("partial deletion stays hidden and a retry can purge the verified remainder", async () => {
    db.rows = migrated();
    db.behavior.partial = true;
    const { service, rows } = serviceFixture();
    const pending = await service.change(owner, id, 0, { action: "erase" });
    expect(pending.item.status).toBe("erasing");
    expect((await service.change(owner, id, 1, { action: "retryErase" })).item.status).toBe(
      "erasing"
    );
    expect((await service.snapshot(owner)).records).toEqual([]);
    expect(
      resolveHits(
        owner,
        db.rows.map((row) => hit(row)),
        rows
      )
    ).toEqual([]);
    expect(db.remove).toHaveBeenCalledTimes(2);
    db.behavior.partial = false;
    expect((await service.change(owner, id, 1, { action: "retryErase" })).item.status).toBe(
      "erased"
    );
    expect(db.rows).toEqual([]);
  });

  test("nonempty spoofed markers block deletion, and candidate cleanup cannot delete a direct memory", async () => {
    const fake = marker();
    fake.payload.data = "Unrelated";
    db.rows = [...migrated(), fake, direct()];
    await expect(purgeIndex(owner, id)).rejects.toThrow("Unverified index marker");
    expect(db.remove).not.toHaveBeenCalled();
    await discardCandidate(owner, source);
    expect(db.rows).toContainEqual(direct());
    const real = marker();
    db.rows.push(real);
    await discardCandidate(owner, String(real.id));
    expect(db.rows).not.toContainEqual(real);
  });
});

test("installed Mem0 maps owner and source metadata, then semantic search expands a single interior hit", async () => {
  const chunks = migrated();
  db.rows = [...chunks.toReversed(), direct(), ...migrated("Other topic.", "other-source")];
  const vectorSearch = mock(async (_vector: number[], limit: number, _filter: unknown) =>
    [
      { ...chunks[2], score: 0.93 },
      { ...chunks[0], score: 0.72 },
      { ...direct(), score: 0.6 },
    ].slice(0, limit)
  );
  // Reuse the installed mapping without its constructor, telemetry, embedding or network dependencies.
  const memory = Object.assign(Object.create(Memory.prototype), {
    _ensureInitialized: async () => {},
    _captureEvent: async () => {},
    embedder: { embed: async () => [0] },
    vectorStore: { search: vectorSearch },
  }) as Memory;
  const found = await memory.search("fiction", { userId: owner, limit: 1 });
  expect(found.results[0]).toMatchObject({
    userId: owner,
    metadata: { sourceMemoryId: source, chunkIndex: 2 },
  });
  expect(searchIds(owner, found.results)).toEqual([id]);
  const client = await import("@/lib/memory/client");
  const getMemory = spyOn(client, "getMemory").mockReturnValue(memory);
  const fence = spyOn(authority, "readMemoryFence").mockResolvedValue({
    enabled: true,
    sequence: 0,
    generation: 0,
  });
  const rows = spyOn(authority, "readManagedMemories").mockResolvedValue(new Map());
  restores.push(
    () => getMemory.mockRestore(),
    () => fence.mockRestore(),
    () => rows.mockRestore()
  );
  const { searchMemories } = await import(`@/lib/memory/store?test=${crypto.randomUUID()}`);
  const response = await searchMemories("fiction", owner, {
    limit: 1,
    userId: other,
    filters: { userId: other },
  });
  expect(response.results).toMatchObject([{ id, memory: fullText, score: 0.93 }]);
  expect(vectorSearch.mock.calls.at(-1)?.[2]).toEqual({ userId: owner });
  expect(rows).toHaveBeenCalledWith(owner, [id]);
  expect(db.scroll.mock.calls[0][1].filter.must).toContainEqual({
    key: "sourceMemoryId",
    match: { any: [source] },
  });
  const backfill = await searchMemories("fiction", owner, { limit: 2 });
  expect(backfill.results.map((entry: { id: string }) => entry.id)).toEqual([id, source]);
  expect(backfill.results[0]?.score).toBe(0.93);

  // Superseded hits are filtered before any plaintext expansion, even if they rank highest.
  rows.mockResolvedValue(
    new Map([[id, { item: erasedRecord(id, 2, at, "erased"), sequence: 2, pointId: null }]])
  );
  db.scroll.mockClear();
  const hidden = await searchMemories("fiction", owner, { limit: 1 });
  expect(hidden.results).toMatchObject([{ id: source, memory: "A separate direct record." }]);
  expect(db.scroll).not.toHaveBeenCalled();

  rows.mockResolvedValue(new Map());
  fence
    .mockResolvedValueOnce({ enabled: true, sequence: 2, generation: 2 })
    .mockResolvedValueOnce({ enabled: true, sequence: 4, generation: 4 });
  await expect(searchMemories("fiction", owner, { limit: 1 })).rejects.toThrow();
});
