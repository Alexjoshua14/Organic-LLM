import { isToolUIPart, type UIMessage } from "ai";

/** Compact Arcadia history after the user has been away from this thread longer than this. */
export const ARCADIA_IDLE_COMPACTION_AFTER_MS = 10 * 60 * 60 * 1000;

const PENDING_TOOL_STATES = new Set(["partial-call", "call", "input-streaming", "input-available"]);

type LegacyToolInvocationPart = {
  type: "tool-invocation";
  state?: string;
};

function isLegacyPendingToolPart(part: UIMessage["parts"][number]): boolean {
  if (!part || typeof part !== "object" || !("type" in part)) return false;
  if (part.type !== "tool-invocation") return false;

  const state = (part as LegacyToolInvocationPart).state;

  return state === "partial-call" || state === "call";
}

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
export function stampTrustedMessageCreatedAt(message: UIMessage, createdAt: unknown): UIMessage {
  const ms = trustedCreatedAtMs(createdAt);

  if (ms === null) return message;

  return { ...message, createdAt: ms };
}

export function lastTrustedThreadActivityMs(
  messages: readonly UIMessage[],
  options: { excludeIds?: Iterable<string> } = {}
): number | null {
  const excluded = new Set(options.excludeIds ?? []);
  let latest: number | null = null;

  for (const message of messages) {
    if (message.id && excluded.has(message.id)) continue;

    const ms = trustedCreatedAtMs(message.createdAt);

    if (ms === null) continue;
    if (latest === null || ms > latest) latest = ms;
  }

  return latest;
}

/**
 * True only when this thread's last trusted activity is **more than** 10 hours before `nowMs`.
 * Missing timestamps do not compact (fail closed: keep the usual window).
 */
export function shouldCompactArcadiaIdleThread(params: {
  messages: readonly UIMessage[];
  nowMs: number;
  excludeIds?: Iterable<string>;
  idleAfterMs?: number;
}): boolean {
  const lastActivityMs = lastTrustedThreadActivityMs(params.messages, {
    excludeIds: params.excludeIds,
  });

  if (lastActivityMs === null) return false;

  const idleAfterMs = params.idleAfterMs ?? ARCADIA_IDLE_COMPACTION_AFTER_MS;

  return params.nowMs - lastActivityMs > idleAfterMs;
}

export function isPendingToolInteractionMessage(message: UIMessage): boolean {
  return message.parts.some(
    (part) =>
      (isToolUIPart(part) && PENDING_TOOL_STATES.has(part.state)) || isLegacyPendingToolPart(part)
  );
}

export function arcadiaIdleContextWindowLabel(params: {
  keptCount: number;
  omittedCount: number;
  olderPointerIds: readonly string[];
}): string {
  const { keptCount, omittedCount, olderPointerIds } = params;
  const first = olderPointerIds[0];
  const last = olderPointerIds[olderPointerIds.length - 1];
  const pointer =
    omittedCount === 0 || !first
      ? "older turns via get_more_chat_history"
      : first === last
        ? `older turn ${first} via get_more_chat_history`
        : `older turns ${first}…${last} via get_more_chat_history`;

  return `idle-compacted window (conversation summary + ${keptCount} recent/pinned/pending; ${omittedCount} ${pointer})`;
}
