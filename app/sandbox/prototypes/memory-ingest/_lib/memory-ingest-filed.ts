import { MEMORY_INGEST_RESUME_WINDOW_MS } from "@/lib/chat/memory-ingest";

/** A memory Delphi just committed, surfaced for the transient "Filed … / Undo" receipt. */
export type FiledMemory = {
  /** Undo is scoped to the version verified at commit time. */
  id: string;
  revision: number;
  text: string;
  topic?: string;
  /** Client receive time — also used to key/reset the chip per filing. */
  ts: number;
};

/**
 * Parse a transient `data-memoryCommitted` stream part (emitted by Delphi's commit_memory)
 * into a {@link FiledMemory}. Resilient to malformed payloads — returns null unless there is
 * real saved text.
 */
export function parseMemoryCommitted(data: unknown): FiledMemory | null {
  if (!data || typeof data !== "object") return null;
  const part = data as { type?: string; data?: unknown };

  if (part.type !== "data-memoryCommitted" || !part.data || typeof part.data !== "object") {
    return null;
  }
  const payload = part.data as {
    id?: unknown;
    revision?: unknown;
    text?: unknown;
    topic?: unknown;
  };
  const text = typeof payload.text === "string" ? payload.text.trim() : "";

  if (
    !text ||
    typeof payload.id !== "string" ||
    !payload.id.trim() ||
    typeof payload.revision !== "number" ||
    !Number.isSafeInteger(payload.revision) ||
    payload.revision <= 0
  )
    return null;

  return {
    id: payload.id,
    revision: payload.revision,
    text,
    topic:
      typeof payload.topic === "string" && payload.topic.trim() ? payload.topic.trim() : undefined,
    ts: Date.now(),
  };
}

/** A failed commit_memory attempt surfaced for the chamber UI. */
export type CommitFailedMemory = {
  text: string;
  topic?: string;
  error: string;
  ts: number;
};

/**
 * Parse a transient `data-memoryCommitFailed` stream part into {@link CommitFailedMemory}.
 */
export function parseMemoryCommitFailed(data: unknown): CommitFailedMemory | null {
  if (!data || typeof data !== "object") return null;
  const part = data as { type?: string; data?: unknown };

  if (part.type !== "data-memoryCommitFailed" || !part.data || typeof part.data !== "object") {
    return null;
  }
  const payload = part.data as { text?: unknown; topic?: unknown; error?: unknown };
  const text = typeof payload.text === "string" ? payload.text.trim() : "";
  const error = typeof payload.error === "string" ? payload.error.trim() : "";

  if (!text || !error) return null;

  return {
    text,
    error,
    topic:
      typeof payload.topic === "string" && payload.topic.trim() ? payload.topic.trim() : undefined,
    ts: Date.now(),
  };
}

/** sessionStorage key for filings in a memory-ingest thread. */
export function sessionFiledStorageKey(chatId: string): string {
  return `memory-ingest-filed:${chatId}`;
}

/** Locale-formatted filing time for expanded detail rows. */
export function formatFiledAt(ts: number): string {
  return new Date(ts).toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Keep filings within the resume window. */
export function filterSessionFiledByWindow(
  items: FiledMemory[],
  now = Date.now(),
  windowMs = MEMORY_INGEST_RESUME_WINDOW_MS
): FiledMemory[] {
  const cutoff = now - windowMs;

  return items.filter((m) => m.ts >= cutoff);
}

/** Ignore late replays and retire receipts outside the session window. */
export function appendSessionFiled(prev: FiledMemory[], next: FiledMemory): FiledMemory[] {
  const current = filterSessionFiledByWindow(prev, next.ts);

  if (current.some((item) => item.id === next.id && item.revision >= next.revision)) return current;

  return [next, ...current.filter((item) => item.id !== next.id)];
}

/** A late acknowledgement must never hide a newer receipt with the same ID. */
export function removeSessionFiled(
  prev: FiledMemory[],
  id: string,
  revision: number
): FiledMemory[] {
  return prev.filter((item) => item.id !== id || item.revision !== revision);
}

/** Old versions wrote the full text here. Never rehydrate a possibly revoked receipt. */
export function discardLegacyReceipts(chatId: string) {
  try {
    window.sessionStorage.removeItem(sessionFiledStorageKey(chatId));
  } catch {
    // Restricted browser storage is already unavailable to this view.
  }
}

export type UndoFiling = (id: string, revision: number) => Promise<boolean>;
