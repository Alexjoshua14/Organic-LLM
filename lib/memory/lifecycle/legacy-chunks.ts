import "server-only";

import type { StoredMemory } from "./authority";

import { createHash } from "node:crypto";

import { decryptMemory, isEncrypted } from "@/lib/crypto/memory-encryption";
import {
  chunkMemoryText,
  migrateMemoryChunkDefaults,
  v2ChunkPointId,
} from "@/lib/memory/migrate-memories-v2-helpers";

export const LINK = "organic_memory_id";
const PREFIX = "v2:";
const FIELDS = ["sourceMemoryId", "chunkIndex", "chunkCount", "migratedFromCollection"];

type Payload = Record<string, unknown>;

function validId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    !!value &&
    value.length <= 256 &&
    value.trim() === value &&
    !value.includes("\0")
  );
}

/** A migrated source and an ordinary Mem0 point can have the same original UUID. */
export function migratedId(source: unknown) {
  return validId(source) && source.length + PREFIX.length <= 256 ? PREFIX + source : null;
}

export function migratedSource(id: string) {
  return id.startsWith(PREFIX) ? id.slice(PREFIX.length) : null;
}

/** Mem0 and marker writes use v4 UUIDs. Never reinterpret an unbound v5 chunk as a standalone point. */
export function pointReference(point: string, metadata: Payload) {
  if (
    !validId(point) ||
    point.startsWith(PREFIX) ||
    typeof metadata !== "object" ||
    !metadata ||
    Array.isArray(metadata)
  )
    return null;
  const v5 = /^[a-f\d]{8}-[a-f\d]{4}-5[a-f\d]{3}-[a-f\d]{4}-[a-f\d]{12}$/i.test(point);

  if (v5 || FIELDS.some((key) => key in metadata)) {
    const { sourceMemoryId, chunkIndex, chunkCount } = metadata;
    const id = migratedId(sourceMemoryId);

    if (
      !id ||
      typeof sourceMemoryId !== "string" ||
      LINK in metadata ||
      typeof chunkIndex !== "number" ||
      !Number.isSafeInteger(chunkIndex) ||
      chunkIndex < 0 ||
      typeof chunkCount !== "number" ||
      !Number.isSafeInteger(chunkCount) ||
      chunkCount <= chunkIndex ||
      point !== v2ChunkPointId(sourceMemoryId, chunkIndex)
    )
      return null;

    return {
      kind: "chunk",
      id,
      source: sourceMemoryId,
      index: chunkIndex,
      count: chunkCount,
    } as const;
  }
  if (LINK in metadata) {
    const id = metadata[LINK];

    return validId(id) ? ({ kind: "marker", id } as const) : null;
  }

  return { kind: "direct", id: point } as const;
}

/**
 * The migration trims its overlapping slices. Remove at most that known overlap,
 * and only when replaying the original splitter reproduces every stored slice.
 * Ambiguous whitespace cannot be reconstructed. Prefer retaining both excerpts.
 */
function joinChunks(pieces: string[]) {
  if (pieces.length === 1) return pieces[0];
  const parts = [pieces[0]];

  for (let i = 1; i < pieces.length; i++) {
    const previous = pieces[i - 1];
    const next = pieces[i];
    let overlap = Math.min(migrateMemoryChunkDefaults.overlapChars, previous.length, next.length);

    while (overlap && !previous.endsWith(next.slice(0, overlap))) overlap--;
    parts.push(overlap ? next.slice(overlap) : "\n\n" + next);
  }
  const text = parts.join("");
  const replay = chunkMemoryText(text);

  return replay.length === pieces.length && replay.every((slice, i) => slice === pieces[i])
    ? text
    : pieces.join("\n\n");
}

type Group = {
  count: number;
  createdAt?: string;
  updatedAt?: string;
  origin?: string;
  embeddingModel?: string;
  pieces: Map<number, string>;
};

/** Groups span scroll pages. No output is safe until the final page has arrived. */
export class MigratedSources {
  private groups = new Map<string, Group | null>();

  add(point: string, payload: Payload) {
    const id = migratedId(payload.sourceMemoryId);

    if (!id || this.groups.get(id) === null) return;
    const invalid = () => {
      this.groups.set(id, null);
    };
    const ref = pointReference(point, payload);

    if (ref?.kind !== "chunk" || typeof payload.data !== "string") return invalid();
    const { createdAt, updatedAt, migratedFromCollection: origin, embeddingModel, hash } = payload;

    if (
      (createdAt !== undefined && typeof createdAt !== "string") ||
      (updatedAt !== undefined && typeof updatedAt !== "string") ||
      (origin !== undefined && typeof origin !== "string") ||
      (embeddingModel !== undefined && typeof embeddingModel !== "string")
    )
      return invalid();
    const group: Group = this.groups.get(id) ?? {
      count: ref.count,
      createdAt,
      origin,
      embeddingModel,
      pieces: new Map(),
    };

    if (
      group.count !== ref.count ||
      group.pieces.has(ref.index) ||
      group.origin !== origin ||
      group.embeddingModel !== embeddingModel ||
      group.createdAt !== createdAt
    )
      return invalid();
    const encrypted = isEncrypted(payload.data);

    if (!encrypted && /^v1:k\d+:/.test(payload.data)) return invalid();
    const text = encrypted ? decryptMemory(payload.data) : payload.data;

    // A legacy per-slice checksum is an integrity hint, never evidence of authorship.
    if (
      !text.trim() ||
      (hash !== undefined && hash !== createHash("md5").update(text).digest("hex"))
    )
      return invalid();
    group.pieces.set(ref.index, text);
    if (updatedAt && (!group.updatedAt || group.updatedAt < updatedAt)) group.updatedAt = updatedAt;
    this.groups.set(id, group);
  }

  /** Only for continuing an already authorized purge after a partial acknowledgement. */
  verifiedRemainder(id: string) {
    const group = this.groups.get(id);

    return !!group && group.pieces.size > 0 && group.pieces.size < group.count;
  }

  *complete(): Generator<StoredMemory> {
    for (const [id, group] of this.groups) {
      if (!group || group.pieces.size !== group.count) continue;
      // Indices are unique and within [0, count), so equal cardinality proves completeness.
      const chunks = Array.from({ length: group.count }, (_, i) => group.pieces.get(i)!);

      yield {
        // This synthetic pointer survives archive/restore. It is never a Qdrant point ID.
        pointId: id,
        sequence: 0,
        item: {
          id,
          revision: 0,
          status: "active",
          text: joinChunks(chunks),
          history: [],
          source: { kind: "legacy", speaker: "unknown" },
          createdAt: group.createdAt,
          updatedAt: group.updatedAt ?? group.createdAt ?? "",
          metadata: {
            sourceMemoryId: migratedSource(id),
            chunkCount: group.count,
            migratedFromCollection: group.origin,
          },
        },
      };
    }
  }
}
