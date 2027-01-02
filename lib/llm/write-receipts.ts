/**
 * Write receipts (COA-650): a model write tool may call something "saved" only after the record
 * was read back through the same account and matched what was sent.
 *
 * Receipts are tool results only; nothing here is persisted or retried. A write is never repeated
 * by this module. Logs carry store, status and field names, never values.
 */
import { createLogger } from "@/lib/logger";

const logger = createLogger("lib/llm/write-receipts.ts");

export type WriteStore = "memory" | "ergon" | "rabbit_hole" | "strata";

export type WriteReceipt = {
  store: WriteStore;
  /** Null when the store never confirmed which record the write produced. */
  id: string | null;
  /** The record's own timestamp when verified; the server clock while pending. */
  timestamp: string;
  status: "verified" | "pending";
  /** `mismatch` covers a field that differs and one the read-back could not compare. */
  reason?: "missing" | "mismatch" | "unauthorized" | "unavailable";
  /** Names (never values) of the fields that did not match. */
  fields?: string[];
};

/** On by default. `WRITE_RECEIPTS_DISABLED=true` restores unverified writes. */
export function writeReceiptsEnabled(): boolean {
  return process.env.WRITE_RECEIPTS_DISABLED !== "true";
}

export const WRITE_RECEIPT_RULE =
  'Write receipts: a write result may carry `receipt` (or `receipts`) with {store, id, timestamp, status}. Say something was saved, created, updated or filed only when its status is "verified". When it is "pending" the write was not confirmed: say it is pending, never that it was saved, and do not repeat the write yourself, because it may already exist. Check with a read tool if one fits, or ask the user. A verified rabbit hole receipt confirms the node was recorded, not that its article finished.';

/** The instruction to append wherever a model is handed a write tool; empty when receipts are off. */
export function writeReceiptInstructions(): string {
  return writeReceiptsEnabled() ? `${WRITE_RECEIPT_RULE}\n` : "";
}

export const PENDING_WRITE_GUIDANCE =
  "Not confirmed. Tell the user this write is pending, not saved. Do not repeat it: it may already exist. Check with a read tool if one fits, or ask the user.";

/** Acknowledgements and template filler that carry nothing worth storing. */
const PLACEHOLDERS = new Set([
  "recorded",
  "saved",
  "noted",
  "filed on stage",
  "placeholder",
  "placeholder text",
  "todo",
  "tbd",
  "tba",
  "n a",
  "none",
  "null",
  "undefined",
  "lorem ipsum",
  "insert text here",
  "insert content here",
  "content",
  "untitled",
  "empty",
]);

const TEMPLATE_SLOT = /^(\{\{[^{}]*\}\}|<[^<>]*>|\[(insert|your|add|placeholder)\b[^\]]*\])$/i;

export function isPlaceholderContent(value: string): boolean {
  const trimmed = value.trim();
  const words = trimmed
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

  return !words || PLACEHOLDERS.has(words) || TEMPLATE_SLOT.test(trimmed);
}

/** Name of the first supplied field that is empty or a placeholder, or null. */
export function placeholderField(fields: Record<string, string | null | undefined>): string | null {
  if (!writeReceiptsEnabled()) return null;

  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === "string" && isPlaceholderContent(value)) return name;
  }

  return null;
}

/** Models often send "" for an optional field they are not using: treat that as not supplied. */
export function optionalText(value: string | undefined): string | undefined {
  return value?.trim() ? value : undefined;
}

export function placeholderError(field: string): string {
  return `Nothing was written: ${field} is empty or a placeholder. Supply the real content.`;
}

export function pendingReceipt(
  store: WriteStore,
  id: string | null,
  reason: NonNullable<WriteReceipt["reason"]> = "unavailable",
  fields?: string[]
): WriteReceipt {
  logger.warn("pendingReceipt", "Write not confirmed", {
    store,
    hasId: Boolean(id),
    reason,
    ...(fields ? { fields } : {}),
  });

  return {
    store,
    id,
    timestamp: new Date().toISOString(),
    status: "pending",
    reason,
    ...(fields ? { fields } : {}),
  };
}

/** Thrown by a read-back when the record is not this account's to see. */
export class ReadBackDenied extends Error {}

/**
 * Read a written record back once and compare it. Never throws: any failure to confirm is a
 * pending receipt.
 */
export async function confirmWrite<T>(args: {
  store: WriteStore;
  id: string;
  /** Returns null when the record is not there. */
  read: () => Promise<T | null | undefined>;
  /** Names of the expected fields the record does not match. */
  mismatched: (record: T) => string[];
  timestamp: (record: T) => unknown;
}): Promise<WriteReceipt> {
  const { store, id } = args;

  try {
    const record = await args.read();

    if (!record) return pendingReceipt(store, id, "missing");

    const fields = args.mismatched(record);

    if (fields.length) return pendingReceipt(store, id, "mismatch", fields);

    const recorded = args.timestamp(record);

    return {
      store,
      id,
      timestamp: typeof recorded === "string" && recorded ? recorded : new Date().toISOString(),
      status: "verified",
    };
  } catch (error) {
    return pendingReceipt(store, id, error instanceof ReadBackDenied ? "unauthorized" : undefined);
  }
}
