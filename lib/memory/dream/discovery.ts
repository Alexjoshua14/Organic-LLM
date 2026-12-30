import type { DreamMemory } from "./types";

import { z } from "zod";

export type DreamInput = {
  ownerId: string;
  enabled: boolean;
  memories: readonly DreamMemory[];
  changedIds: readonly string[];
  /** ISO timestamp, with inclusive starts and exclusive ends. */
  asOf?: string;
};

/** An expiry or one relationship. Never transitively join A–B and B–C. */
export type DreamGroup = {
  rows: [DreamMemory] | [DreamMemory, DreamMemory];
  basis: "expiry" | "exact" | "reference" | "attribute" | "overlap";
  overlap: number;
};

const MAX_GROUPS = 128;
// Limit dense, repetitive histories even when every row has the same topic.
// Stop before the next fan-out. The caller sees an upper bound on skipped pairs.
const MAX_POSTINGS = 500_000;
const DateValue = z.union([z.iso.date(), z.iso.datetime({ offset: true })]);

export function evidenceDate(date: string): number {
  return DateValue.safeParse(date).success ? Date.parse(date) : NaN;
}

export function validInterval(row: DreamMemory) {
  const from = row.validFrom === undefined ? -Infinity : evidenceDate(row.validFrom);
  const until = row.validUntil === undefined ? Infinity : evidenceDate(row.validUntil);

  return from < until;
}

const COMMON = new Set(
  "a an the as at in into my their to for with and is of I on me we or user prefers likes"
    .toLowerCase()
    .split(" ")
);

function normalized(text: string): string {
  return text.normalize("NFKC").trim().replace(/\s+/gu, " ");
}

function describe(row: DreamMemory) {
  const text = normalized(row.text);
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  const terms = new Set(words.filter((word) => !COMMON.has(word)).slice(0, 64));

  return { row, text, terms, links: new Set(row.relatedIds) };
}

export function sameSource(a: DreamMemory, b: DreamMemory) {
  return (
    a.source.kind !== "legacy" &&
    a.source.kind === b.source.kind &&
    a.source.speaker === b.source.speaker &&
    a.source.channel === b.source.channel &&
    !!(a.source.messageId || a.source.callId) &&
    a.source.callId === b.source.callId &&
    a.source.messageId === b.source.messageId &&
    a.source.threadId === b.source.threadId
  );
}

function relationship(
  a: ReturnType<typeof describe>,
  b: ReturnType<typeof describe>
): DreamGroup | null {
  const left = a.row;
  const right = b.row;

  if (
    (left.subject && right.subject && left.subject !== right.subject) ||
    (left.scope && right.scope && left.scope !== right.scope) ||
    (left.kind && right.kind && (left.kind === "idea") !== (right.kind === "idea"))
  )
    return null;

  const rows: DreamGroup["rows"] = [left, right];

  if (a.text === b.text) return { rows, basis: "exact", overlap: 1 };

  const linked = a.links.has(right.id) || b.links.has(left.id);
  const attribute = left.attribute && left.attribute === right.attribute;
  let count = 0;

  for (const term of a.terms) if (b.terms.has(term)) count++;
  const overlap = count / Math.max(1, Math.min(a.terms.size, b.terms.size));

  if (linked) return { rows, basis: "reference", overlap };
  if (attribute) return { rows, basis: "attribute", overlap };
  if (count >= 2 && overlap >= 0.4) return { rows, basis: "overlap", overlap };

  return null;
}

export function discoverChangedGroups(input: DreamInput): {
  groups: DreamGroup[];
  omittedGroups: number;
} {
  const groups: DreamGroup[] = [];
  let omittedGroups = 0;

  if (!input.enabled || !input.ownerId.trim() || !input.changedIds.length)
    return { groups, omittedGroups };

  const changed = new Set(input.changedIds);
  const seen = new Set<string>();
  const invalid = new Set<string>();
  const now = input.asOf === undefined ? Date.now() : evidenceDate(input.asOf);

  // Never choose between conflicting revisions in a caller's snapshot.
  for (const row of input.memories) {
    if (row.ownerId !== input.ownerId) continue;
    if (seen.has(row.id)) invalid.add(row.id);
    seen.add(row.id);
  }

  const active = input.memories
    .filter(
      (row) =>
        row.ownerId === input.ownerId &&
        row.status === "active" &&
        row.id.trim() &&
        row.text.trim() &&
        !invalid.has(row.id)
    )
    .map(describe)
    .sort((a, b) => a.row.id.localeCompare(b.row.id));

  // Bounded output even when many entries have the same wording. Keep the
  // number omitted visible so the caller cannot treat a partial pass as done.
  function emit(group: DreamGroup) {
    if (groups.length < MAX_GROUPS) groups.push(group);
    else omittedGroups++;
  }

  for (const a of active) {
    if (!changed.has(a.row.id)) continue;
    if (a.row.validUntil && validInterval(a.row) && evidenceDate(a.row.validUntil) <= now) {
      emit({ rows: [a.row], basis: "expiry", overlap: 0 });
    }
  }
  // Index both ends of a reference and compare only rows that share a key.
  // The full relationship test below still enforces direction, scope and overlap.
  const index = new Map<string, number[]>();

  function keys(item: ReturnType<typeof describe>) {
    const keys = ["text:" + item.text, "id:" + item.row.id];

    if (item.row.attribute) keys.push("attribute:" + item.row.attribute);
    for (const id of item.links) keys.push("id:" + id);
    if (item.terms.size >= 2) for (const term of item.terms) keys.push("term:" + term);

    return keys;
  }

  for (const [i, item] of active.entries()) {
    for (const key of keys(item)) {
      const bucket = index.get(key);

      if (bucket) bucket.push(i);
      else index.set(key, [i]);
    }
  }

  let budget = MAX_POSTINGS;
  let priorChanges = 0;

  for (const [i, a] of active.entries()) {
    if (!changed.has(a.row.id)) continue;
    const buckets = keys(a).map((key) => index.get(key)!);

    for (const bucket of buckets) budget -= bucket.length;
    if (budget < 0) {
      omittedGroups += active.length - 1 - priorChanges;
      priorChanges++;
      continue;
    }
    const candidates = new Set<number>();

    for (const bucket of buckets)
      for (const j of bucket)
        if (j !== i && (j > i || !changed.has(active[j]!.row.id))) candidates.add(j);
    for (const j of [...candidates].sort((a, b) => a - b)) {
      const pair = relationship(a, active[j]!);

      if (pair) emit(pair);
    }
    priorChanges++;
  }

  return { groups, omittedGroups };
}
