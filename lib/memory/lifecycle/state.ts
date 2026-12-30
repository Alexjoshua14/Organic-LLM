import { z } from "zod";

const source = z.object({
  kind: z.enum(["explicit", "inferred", "legacy"]),
  speaker: z.enum(["user", "assistant", "other", "unknown"]),
  threadId: z.string().min(1).max(512).optional(),
  messageId: z.string().min(1).max(512).optional(),
  callId: z.string().min(1).max(512).optional(),
  channel: z.string().max(80).optional(),
});

const revision = z.number().int().nonnegative();
const qualifiers = {
  subject: z.string().max(256).optional(),
  scope: z.string().max(256).optional(),
  attribute: z.string().max(256).optional(),
  validFrom: z.string().optional(),
  validUntil: z.string().optional(),
  kind: z.enum(["preference", "idea", "fact"]).optional(),
};

const history = z.object({
  ...qualifiers,
  action: z.enum(["archive", "restore", "correct"]),
  at: z.string(),
  text: z.string(),
  source,
  revision,
});

export const memoryRecordSchema = z.object({
  id: z.string().min(1).max(256),
  revision,
  status: z.enum(["active", "archived", "erasing", "erased"]),
  text: z.string(),
  createdAt: z.string().optional(),
  updatedAt: z.string(),
  source,
  history: z.array(history),
  ...qualifiers,
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export type MemoryRecord = z.infer<typeof memoryRecordSchema>;
export type MemorySource = z.infer<typeof source>;
export type MemoryHistory = z.infer<typeof history>;
export type MemoryChange =
  | { action: "archive" | "restore" | "erase" }
  | { action: "finishErase" }
  | { action: "correct"; text: string };

export class MemoryConflict extends Error {
  constructor() {
    super("Memory changed. Refresh and try again.");
  }
}
export class MemoryOff extends Error {
  constructor() {
    super("Memory is off.");
  }
}

export function isMemoryVisible(row: MemoryRecord, enabled: boolean) {
  return enabled && row.status === "active";
}

export function isCurrentlyApplicable(
  row: Pick<MemoryRecord, "status" | "validFrom" | "validUntil">,
  now = new Date()
) {
  const timestamp = now.getTime();

  return (
    row.status === "active" &&
    (!row.validFrom || Date.parse(row.validFrom) <= timestamp) &&
    (!row.validUntil || Date.parse(row.validUntil) > timestamp)
  );
}

// Only the opaque identity and revision remain after revocation, even during a failed purge.
export function erasedRecord(
  id: string,
  version: number,
  at: string,
  status: "erasing" | "erased"
): MemoryRecord {
  return {
    id,
    revision: version,
    status,
    text: "",
    updatedAt: at,
    source: { kind: "legacy", speaker: "unknown" },
    history: [],
  };
}

export function transitionMemory(
  row: MemoryRecord,
  change: MemoryChange,
  expectedRevision: number,
  at: string
): MemoryRecord {
  if (row.revision !== expectedRevision || row.status === "erased") throw new MemoryConflict();
  const next = row.revision + 1;

  if (change.action === "finishErase") {
    if (row.status !== "erasing") throw new MemoryConflict();

    return erasedRecord(row.id, next, at, "erased");
  }
  if (row.status === "erasing") throw new MemoryConflict();
  if (change.action === "erase") return erasedRecord(row.id, next, at, "erasing");

  if (change.action === "restore" ? row.status !== "archived" : row.status !== "active") {
    throw new MemoryConflict();
  }
  const previous: MemoryHistory = {
    revision: row.revision,
    subject: row.subject,
    scope: row.scope,
    attribute: row.attribute,
    kind: row.kind,
    validFrom: row.validFrom,
    validUntil: row.validUntil,
    text: row.text,
    source: row.source,
    action: change.action,
    at,
  };
  const updated: MemoryRecord = {
    ...row,
    revision: next,
    updatedAt: at,
    status: change.action === "archive" ? "archived" : "active",
    history: [...row.history, previous],
  };

  if (change.action === "correct") {
    const text = change.text.trim();

    if (!text || text.length > 12000 || row.text === text) throw new MemoryConflict();
    updated.text = text;
    updated.source = { kind: "explicit", speaker: "user", channel: "correction" };
    // The prior extractor's labels may themselves be what the owner corrected.
    delete updated.metadata;
    delete updated.subject;
    delete updated.scope;
    delete updated.attribute;
    delete updated.kind;
    delete updated.validFrom;
    delete updated.validUntil;
  }

  return updated;
}

export type MemoryFence = {
  enabled: boolean;
  /** Last authoritative change, assigned by the database rather than the caller. */
  invalidated_at?: string | null;
  /** Advances on changes that can invalidate work, including off → on. */
  generation: number;
  /** Advances on every successful commit, including independent appends. */
  sequence: number;
};

export function requireCurrentMemory(
  current: MemoryFence,
  expected: Pick<MemoryFence, "generation">,
  allowOff = false
) {
  if (!allowOff && !current.enabled) throw new MemoryOff();
  if (current.generation !== expected.generation) throw new MemoryConflict();
}
