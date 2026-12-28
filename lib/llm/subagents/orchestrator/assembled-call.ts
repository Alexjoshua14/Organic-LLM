/**
 * Client-safe view of a `dispatch_subagent` assembled call. Tool output can hold assignment
 * context; this keeps only labels, counts and refs — never memory text or brief bodies.
 */

const MEMORY_REF_CAP = 6;
const OMISSION_CAP = 6;
const REF_CHARS = 96;
const OMISSION_CHARS = 160;

export type AssembledCallReservationStatus =
  | "unavailable"
  | "would_reserve"
  | "reserved"
  | "refused";

export type AssembledCallView = {
  modelId: string;
  modelName: string;
  named: boolean;
  effort: string;
  toolCount: number;
  withheldCount: number;
  toolsCallable: boolean | null;
  /** Null on calls saved before dispatches carried access. */
  access: "read" | "write" | null;
  memoryCount: number;
  memoryRefs: string[];
  estimatedInputTokens: number | null;
  estimatedColdCostUsd: number | null;
  ceilingUsd: number | null;
  reservationStatus: AssembledCallReservationStatus;
  reservedUsd: number | null;
  /** Present on a reserved hold. Admin diagnostics only — never shown in the thread row. */
  reservationId: string | null;
  omissions: string[];
};

function record(value: unknown): Record<string, unknown> | null {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown, max = REF_CHARS): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();

  if (!trimmed) return null;

  return trimmed.length > max ? `${trimmed.slice(0, max - 1)}…` : trimmed;
}

function num(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

const RESERVATION: ReadonlySet<string> = new Set([
  "unavailable",
  "would_reserve",
  "reserved",
  "refused",
]);

/**
 * Read the assembled-call object from a dispatch tool result. Unknown or oversized fields are
 * dropped rather than rendered.
 */
export function parseAssembledCall(output: unknown): AssembledCallView | null {
  const root = record(output);
  const call = record(root?.call) ?? (root?.brief != null || root?.model != null ? root : null);

  if (!call) return null;
  const model = record(call.model);
  const tools = record(call.tools);
  const cost = record(call.cost);
  const reservation = record(call.reservation);
  const modelId = str(model?.id) ?? str(call.model);
  const modelName = str(model?.name) ?? modelId;

  if (!modelId || !modelName) return null;
  const statusRaw = str(reservation?.status, 32);
  const reservationStatus: AssembledCallReservationStatus = RESERVATION.has(statusRaw ?? "")
    ? (statusRaw as AssembledCallReservationStatus)
    : "unavailable";
  const memories = Array.isArray(call.memories) ? call.memories : [];
  const memoryRefs = memories
    .map((entry) => str(record(entry)?.ref))
    .filter((ref): ref is string => Boolean(ref))
    .slice(0, MEMORY_REF_CAP);
  const omissions = Array.isArray(call.omissions)
    ? call.omissions
        .map((line) => str(line, OMISSION_CHARS))
        .filter((line): line is string => Boolean(line))
        .slice(0, OMISSION_CAP)
    : [];
  const effective = Array.isArray(tools?.effective) ? tools.effective : [];
  const withheld = Array.isArray(tools?.withheld) ? tools.withheld : [];

  return {
    modelId,
    modelName,
    named: model?.named === true,
    effort: str(call.effort, 16) ?? "auto",
    toolCount: effective.length,
    withheldCount: withheld.length,
    toolsCallable: typeof tools?.callable === "boolean" ? tools.callable : null,
    access: tools?.access === "read" || tools?.access === "write" ? tools.access : null,
    memoryCount: memories.length,
    memoryRefs,
    estimatedInputTokens: num(cost?.estimatedInputTokens),
    estimatedColdCostUsd: num(cost?.estimatedColdCostUsd),
    ceilingUsd: num(cost?.ceilingUsd) ?? num(reservation?.ceilingUsd),
    reservationStatus,
    reservedUsd: num(reservation?.reservedUsd),
    reservationId: reservationStatus === "reserved" ? str(reservation?.reservationId, 64) : null,
    omissions,
  };
}

/** What the run was allowed to do, for the line that also counts its tools. */
export function accessLabel(call: AssembledCallView): string | null {
  if (!call.access || call.toolsCallable === false) return null;

  return call.access === "write" ? "can make changes" : "read-only";
}

export function reservationLabel(call: AssembledCallView): string | null {
  switch (call.reservationStatus) {
    case "reserved":
      return call.reservedUsd != null ? `held $${call.reservedUsd.toFixed(2)}` : "spend held";
    case "would_reserve":
      return "would hold spend";
    case "refused":
      return "spend hold refused";
    default:
      return null;
  }
}
