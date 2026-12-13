import type { UIMessage } from "ai";

/** Compact Arcadia history after the user has been away from this thread longer than this. */
export const ARCADIA_IDLE_COMPACTION_AFTER_MS = 10 * 60 * 60 * 1000;

const PENDING_TOOL_STATES = new Set([
  "partial-call",
  "call",
  "input-streaming",
  "input-available",
  "approval-requested",
  "approval-responded",
]);

/** Added when decoding trusted rows. The SDK no longer defines UIMessage.createdAt. */
export type StampedUIMessage = UIMessage & { serverCreatedAtMs?: number };

/** Server `messages.created_at` as milliseconds, or null when the value is not a real timestamp. */
export function trustedCreatedAtMs(createdAt: unknown): number | null {
  if (typeof createdAt === "number" && Number.isFinite(createdAt)) return createdAt;
  if (typeof createdAt !== "string") return null;

  const parsed = Date.parse(createdAt);

  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Prefer the database row timestamp over any client-supplied `createdAt` on the JSON payload.
 * Does not change stored ciphertext.
 */
export function stampTrustedMessageCreatedAt(
  message: UIMessage,
  createdAt: unknown
): StampedUIMessage {
  const ms = trustedCreatedAtMs(createdAt);

  return { ...message, serverCreatedAtMs: ms ?? undefined };
}

export type ArcadiaIdleThreadParams = {
  messages: readonly StampedUIMessage[];
  nowMs: number;
  excludeIds?: Iterable<string>;
  idleAfterMs?: number;
};

/** Latest idle gap in loaded server history, including the open gap to `nowMs`. */
export type ArcadiaIdleGap = {
  compact: boolean;
  /** Last trusted activity before that gap. Messages after this are post-gap. */
  preGapLastMs: number | null;
};

function trustedActivitySamples(
  messages: readonly StampedUIMessage[],
  excludeIds?: Iterable<string>
): number[] {
  const excluded = new Set(excludeIds ?? []);
  const samples: number[] = [];

  for (const message of messages) {
    if (message.id && excluded.has(message.id)) continue;

    const ms = trustedCreatedAtMs(message.serverCreatedAtMs);

    if (ms === null) return [];
    samples.push(ms);
  }

  samples.sort((left, right) => left - right);

  return samples;
}

export function lastTrustedThreadActivityMs(
  messages: readonly StampedUIMessage[],
  options: { excludeIds?: Iterable<string> } = {}
): number | null {
  const samples = trustedActivitySamples(messages, options.excludeIds);

  return samples.length === 0 ? null : samples[samples.length - 1]!;
}

function latestIdleGapBefore(samples: readonly number[], idleAfterMs: number): number | null {
  let preGapLastMs: number | null = null;

  for (let index = 1; index < samples.length; index += 1) {
    const previous = samples[index - 1]!;
    const current = samples[index]!;

    if (current - previous > idleAfterMs) preGapLastMs = previous;
  }

  return preGapLastMs;
}

/**
 * The latest trusted idle gap in already-loaded history, including absence through `nowMs`.
 * Missing timestamps do not compact (fail closed: keep the usual window).
 */
export function findLatestArcadiaIdleGap(params: ArcadiaIdleThreadParams): ArcadiaIdleGap {
  const idleAfterMs = params.idleAfterMs ?? ARCADIA_IDLE_COMPACTION_AFTER_MS;
  const samples = trustedActivitySamples(params.messages, params.excludeIds);

  if (samples.length === 0) {
    return { compact: false, preGapLastMs: null };
  }

  let preGapLastMs = latestIdleGapBefore(samples, idleAfterMs);
  const lastActivityMs = samples[samples.length - 1]!;

  if (params.nowMs - lastActivityMs > idleAfterMs) {
    preGapLastMs = lastActivityMs;
  }

  return {
    compact: preGapLastMs !== null,
    preGapLastMs,
  };
}

export function arcadiaIdleCompactOptions(params: ArcadiaIdleThreadParams): {
  idleCompact: boolean;
  idlePreGapLastMs: number | null;
} {
  const gap = findLatestArcadiaIdleGap(params);

  return {
    idleCompact: gap.compact,
    idlePreGapLastMs: gap.preGapLastMs,
  };
}

/**
 * True when loaded history has a trusted gap of **more than** 10 hours, including
 * the open gap from last activity to `nowMs`.
 */
export function shouldCompactArcadiaIdleThread(params: ArcadiaIdleThreadParams): boolean {
  return findLatestArcadiaIdleGap(params).compact;
}

export function isPendingToolInteractionMessage(message: UIMessage): boolean {
  return message.parts.some((part) => {
    // Encrypted history can contain the legacy tool-invocation shape as well as SDK tools.
    const tool: { type: string; state?: string } = part;

    return (
      (tool.type === "dynamic-tool" || tool.type.startsWith("tool-")) &&
      tool.state != null &&
      PENDING_TOOL_STATES.has(tool.state)
    );
  });
}

export function arcadiaIdleContextWindowLabel(params: {
  keptCount: number;
  omittedCount: number;
  olderPointerIds: readonly string[];
}): string {
  const { keptCount, omittedCount, olderPointerIds } = params;
  // A message id can originate from the client. Keep arbitrary text out of instructions.
  const pointers = olderPointerIds.filter((id) => /^[a-zA-Z0-9_-]{1,96}$/.test(id));
  const first = pointers[0];
  const last = pointers.at(-1);
  const pointer =
    omittedCount === 0 || !first
      ? "older turns via get_more_chat_history"
      : first === last
        ? `older turn ${first} via get_more_chat_history`
        : `older turns ${first}…${last} via get_more_chat_history`;

  return `idle-compacted window (conversation summary + ${keptCount} recent/pinned/pending; ${omittedCount} ${pointer})`;
}
