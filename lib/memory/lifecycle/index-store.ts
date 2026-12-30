import "server-only";

import type { Schemas } from "@qdrant/js-client-rest";
import type { MemoryItemType } from "@/lib/schemas/memory";
import type { MemoryRecord } from "./state";
import type { StoredMemory } from "./authority";

import { randomUUID } from "node:crypto";

import { isCurrentlyApplicable } from "./state";
import { LINK, migratedId, migratedSource, MigratedSources, pointReference } from "./legacy-chunks";

import { getMemoryQdrantClient } from "@/config/memory-qdrant-client";
import {
  MEMORY_PRODUCTION_QDRANT_COLLECTION as collection,
  MEMORY_PRODUCTION_EMBEDDING_DIMS,
} from "@/config/memory-production-meta";
import { isEncrypted, decryptMemory } from "@/lib/crypto/memory-encryption";
import { Mem0OllamaEmbedder } from "@/lib/memory/mem0-ollama-embedder";
import { v2ChunkPointId } from "@/lib/memory/migrate-memories-v2-helpers";
import { runMemoryStore } from "@/lib/memory/run-memory-store";

const embedder = new Mem0OllamaEmbedder();

type SearchHit = MemoryItemType & { userId?: string };

export function logicalId(hit: MemoryItemType) {
  return pointReference(String(hit.id), hit.metadata ?? {})?.id ?? null;
}

export function searchIds(owner: string, hits: SearchHit[]) {
  return [
    ...new Set(
      hits
        .filter((hit) => hit.userId === owner)
        .map(logicalId)
        .filter((id) => id !== null)
    ),
  ];
}

export function toMemoryItem(row: MemoryRecord, score?: number): MemoryItemType {
  const references = row.metadata?.reference_count;
  const metadata: Record<string, unknown> =
    row.source.kind === "legacy"
      ? {
          reference_count:
            typeof references === "number" && Number.isSafeInteger(references) && references >= 0
              ? references
              : 0,
        }
      : { ...row.metadata };

  // Ingestion metadata must not supply qualifiers or provenance absent from the authority.
  for (const field of [
    "source",
    "subject",
    "attribute",
    "kind",
    "scope",
    "validFrom",
    "validUntil",
    LINK,
    "sourceMemoryId",
    "chunkIndex",
    "chunkCount",
  ])
    delete metadata[field];

  return {
    id: row.id,
    memory: row.text,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt || undefined,
    score,
    metadata: {
      ...metadata,
      speaker: row.source.speaker,
      assertedAt: row.history.findLast((entry) => entry.action === "correct")?.at ?? row.createdAt,
      ...(row.subject ? { subject: row.subject } : {}),
      ...(row.attribute ? { attribute: row.attribute } : {}),
      ...(row.validFrom ? { validFrom: row.validFrom } : {}),
      ...(row.validUntil ? { validUntil: row.validUntil } : {}),
      revision: row.revision,
      provenance: row.source.kind,
      ...(row.source.channel ? { source: row.source.channel } : {}),
      ...(row.kind ? { kind: row.kind } : {}),
      ...(row.scope ? { scope: row.scope } : {}),
    },
  };
}

/** Marker-only points are never evidence. Only the currently committed pointer can resolve them. */
export function resolveHits(owner: string, hits: SearchHit[], records: Map<string, StoredMemory>) {
  const visible = new Map<string, MemoryItemType>();

  for (const hit of hits) {
    if (!owner || hit.userId !== owner) continue;
    const point = String(hit.id);
    const ref = pointReference(point, hit.metadata ?? {});

    if (!ref) continue;
    const registered = records.get(ref.id);
    let item: MemoryRecord;

    if (registered) {
      if (registered.item.id !== ref.id || !isCurrentlyApplicable(registered.item)) continue;
      if (ref.kind === "chunk") {
        // A correction switches to a new marker. No old chunk, even an exact vector match,
        // may activate the correction or expose the previous text.
        if (
          registered.pointId !== ref.id ||
          registered.item.source.kind !== "legacy" ||
          registered.item.metadata?.sourceMemoryId !== ref.source ||
          registered.item.metadata?.chunkCount !== ref.count
        )
          continue;
      } else if (registered.pointId !== point) continue;
      item = registered.item;
    } else {
      if (ref.kind !== "direct") continue;
      const direct = legacyRecord(owner, point, {
        ...hit.metadata,
        userId: owner,
        data: hit.memory,
        createdAt: hit.createdAt,
        updatedAt: hit.updatedAt,
      });

      if (!direct) continue;
      item = direct.item;
    }
    const previous = visible.get(item.id);

    if (!previous || (hit.score ?? -Infinity) > (previous.score ?? -Infinity))
      visible.set(item.id, toMemoryItem(item, hit.score));
  }

  return [...visible.values()];
}

function owned(owner: string) {
  return { key: "userId", match: { value: owner } };
}

function asPoint(id: string) {
  return /^\d+$/.test(id) && Number.isSafeInteger(Number(id)) ? Number(id) : id;
}

export function legacyRecord(
  owner: string,
  id: string,
  payload: Record<string, unknown>
): StoredMemory | null {
  if (
    !owner ||
    payload.userId !== owner ||
    pointReference(id, payload)?.kind !== "direct" ||
    typeof payload.data !== "string"
  )
    return null;

  const { data, createdAt, updatedAt, ...metadata } = payload;

  for (const key of ["userId", "textLemmatized", "hash"]) delete metadata[key];
  const created = typeof createdAt === "string" ? createdAt : undefined;
  const text = isEncrypted(data) ? decryptMemory(data) : data;

  if (!text.trim()) return null;

  return {
    item: {
      id,
      revision: 0,
      status: "active",
      text,
      history: [],
      metadata,
      source: { kind: "legacy", speaker: "unknown" },
      createdAt: created,
      updatedAt: typeof updatedAt === "string" ? updatedAt : (created ?? ""),
    },
    pointId: id,
    sequence: 0,
  };
}

type Scope = { must?: Schemas["Condition"][]; should?: Schemas["Condition"][] };

async function* scan(
  owner: string,
  context: "loadLegacy" | "inspectPurge" | "readLegacy",
  scope: Scope
) {
  if (!owner) throw new Error("Missing memory owner");
  const filter = { ...scope, must: [owned(owner), ...(scope.must ?? [])] };
  let offset: string | number | undefined;
  const visited = new Set<string | number>();

  do {
    const page = await runMemoryStore(context, () =>
      getMemoryQdrantClient().scroll(collection, {
        filter,
        limit: 256,
        with_payload: true,
        with_vector: false,
        offset,
      })
    );

    for (const point of page.points) {
      if (!point.payload || point.payload.userId !== owner) {
        if (context === "inspectPurge") throw new Error("Unverified memory owner");
        continue;
      }
      if (typeof point.id !== "string" && !Number.isSafeInteger(point.id))
        throw new Error("Unsupported memory index identifier");
      yield { id: String(point.id), payload: point.payload };
    }
    const next = page.next_page_offset;

    if (next != null && typeof next !== "number" && typeof next !== "string")
      throw new Error("Unsupported memory index cursor");
    offset = next ?? undefined;
    if (offset !== undefined) {
      if (visited.has(offset)) throw new Error("Incomplete memory list");
      visited.add(offset);
    }
  } while (offset !== undefined);
}

export async function readLegacy(owner: string, id: string) {
  const source = migratedSource(id);

  if (source !== null) {
    if (migratedId(source) !== id) return null;
    const records = new Map<string, StoredMemory>();

    await loadLegacy(owner, records, [source]);

    return records.get(id) ?? null;
  }
  // Individual chunk UUIDs and marker payloads never become distinct editable facts.
  if (pointReference(id, {})?.kind !== "direct") return null;
  for await (const point of scan(owner, "readLegacy", { must: [{ has_id: [asPoint(id)] }] })) {
    if (point.id === id) return legacyRecord(owner, id, point.payload);
  }

  return null;
}

export async function loadLegacy(
  owner: string,
  records: Map<string, StoredMemory>,
  sources?: string[]
) {
  const selected = sources && new Set(sources);
  const scope = sources ? { must: [{ key: "sourceMemoryId", match: { any: sources } }] } : {};
  const chunks = new MigratedSources();

  for await (const { id, payload } of scan(owner, "loadLegacy", scope)) {
    const source = payload.sourceMemoryId;
    const logical = migratedId(source);

    if (logical) {
      if (selected && (typeof source !== "string" || !selected.has(source))) continue;
      if (!records.has(logical)) chunks.add(id, payload);
    } else if (!selected && !records.has(id)) {
      const legacy = legacyRecord(owner, id, payload);

      if (legacy) records.set(id, legacy);
    }
  }
  for (const record of chunks.complete()) records.set(record.item.id, record);
}

/** Semantic top-k may contain only the middle of a source. Hydrate full groups, never hit fragments. */
export async function hydrateLegacyHits(
  owner: string,
  ids: string[],
  records: Map<string, StoredMemory>
) {
  const sources = ids.flatMap((id) => {
    const source = migratedSource(id);
    const row = records.get(id);

    // Archived, corrected and erased sources are never rehydrated from stale index points.
    return source && (!row || (row.pointId === id && isCurrentlyApplicable(row.item)))
      ? [source]
      : [];
  });

  if (!sources.length) return records;
  const eligible = new Map(records);
  const batch = 64;

  for (let i = 0; i < sources.length; i += batch) {
    const selected = sources.slice(i, i + batch);
    const full = new Map<string, StoredMemory>();

    await loadLegacy(owner, full, selected);
    for (const source of selected) {
      const id = migratedId(source)!;
      const registered = records.get(id);
      const legacy = full.get(id);

      if (
        !legacy ||
        (registered &&
          (legacy.item.text !== registered.item.text ||
            legacy.item.metadata?.chunkCount !== registered.item.metadata?.chunkCount))
      )
        eligible.delete(id);
      else if (!registered) eligible.set(id, legacy);
    }
  }

  return eligible;
}

/** Build a new immutable candidate, without personal text in its payload or Mem0's auxiliary SQLite history. */
export async function indexCandidate(
  owner: string,
  item: MemoryRecord,
  authorize: () => Promise<void>
) {
  const vector = await runMemoryStore("indexEmbedding", () => embedder.embed(item.text));

  if (vector.length !== MEMORY_PRODUCTION_EMBEDDING_DIMS)
    throw new Error("Embedding dimension mismatch");
  await authorize();
  const id = randomUUID();

  await runMemoryStore("indexCandidate", () =>
    getMemoryQdrantClient().upsert(collection, {
      wait: true,
      points: [
        { id, vector, payload: { userId: owner, data: "", [LINK]: item.id, reference_count: 0 } },
      ],
    })
  );

  return id;
}

/** Filter on the owner at the database, including during retries. No unrestricted delete by id. */
export async function discardCandidate(owner: string, point: string) {
  if (!owner || pointReference(point, {})?.kind !== "direct")
    throw new Error("Invalid marker identifier");
  await runMemoryStore("discardCandidate", () =>
    getMemoryQdrantClient().delete(collection, {
      wait: true,
      filter: {
        must: [owned(owner), { has_id: [point] }, { key: "data", match: { value: "" } }],
        must_not: [{ is_empty: { key: LINK } }],
      },
    })
  );
}

export async function purgeIndex(owner: string, id: string, retry = false) {
  const source = migratedSource(id);

  if (
    !owner ||
    (source !== null ? migratedId(source) !== id : pointReference(id, {})?.kind !== "direct")
  )
    throw new Error("Invalid memory removal target");
  const linkMatch = { key: LINK, match: { value: id } };
  const legacyMatch =
    source === null
      ? { has_id: [asPoint(id)] }
      : { key: "sourceMemoryId", match: { value: source } };
  const scope = {
    should: [
      linkMatch,
      legacyMatch,
      // Also detect a stripped first slice instead of certifying false absence.
      ...(source !== null ? [{ has_id: [v2ChunkPointId(source, 0)] }] : []),
    ],
  };
  const markers: string[] = [];
  const legacy: (string | number)[] = [];
  const chunks = new MigratedSources();

  // A payload alone cannot grant deletion authority. Preflight the complete source and bind
  // the transaction to physical points as well as the owner and exact source/marker key.
  for await (const point of scan(owner, "inspectPurge", scope)) {
    const ref = pointReference(point.id, point.payload);

    if (!ref || ref.id !== id) throw new Error("Unverified memory removal target");
    if (ref.kind === "marker") {
      if (point.payload.data !== "") throw new Error("Unverified index marker");
      markers.push(point.id);
    } else {
      if (ref.kind === "chunk") chunks.add(point.id, point.payload);
      else if (typeof point.payload.data !== "string" || !point.payload.data.trim())
        throw new Error("Invalid direct memory point");
      legacy.push(asPoint(point.id));
    }
  }
  if (
    source !== null &&
    legacy.length &&
    !chunks.complete().next().value &&
    !(retry && chunks.verifiedRemainder(id))
  )
    throw new Error("Incomplete memory source");
  const verified: Schemas["Condition"][] = [];

  if (markers.length)
    verified.push({
      must: [{ has_id: markers }, linkMatch, { key: "data", match: { value: "" } }],
    });
  if (legacy.length)
    verified.push({ must: [{ has_id: legacy }, legacyMatch, { is_empty: { key: LINK } }] });
  // A previous purge may have succeeded even if its acknowledgement never arrived.
  if (!verified.length) return;
  const client = getMemoryQdrantClient();

  await runMemoryStore("purgeIndex", () =>
    client.delete(collection, {
      wait: true,
      filter: { must: [owned(owner)], should: verified },
    })
  );
  const check = await runMemoryStore("verifyPurge", () =>
    client.scroll(collection, {
      filter: {
        must: [owned(owner)],
        should: [...scope.should, { has_id: [...markers, ...legacy] }],
      },
      limit: 1,
      with_payload: false,
      with_vector: false,
    })
  );

  if (check.points.length || check.next_page_offset != null)
    throw new Error("Memory removal pending");
}
