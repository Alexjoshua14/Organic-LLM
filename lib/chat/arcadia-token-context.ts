import type { UIMessage } from "ai";

import {
  type StampedUIMessage,
  isPendingToolInteractionMessage,
  trustedCreatedAtMs,
} from "@/lib/chat/arcadia-idle-compaction";

/** Max tokens of thread message history sent to the model (Arcadia token-window prototype). */
export const ARCADIA_MESSAGE_TOKEN_BUDGET = 50_000;

/** Pinned messages may consume at most this fraction of {@link ARCADIA_MESSAGE_TOKEN_BUDGET}. */
export const ARCADIA_PINNED_BUDGET_RATIO = 0.2;

/** Always keep at least this many recent non-summary messages after condensation. */
export const ARCADIA_MIN_RECENT_MESSAGES = 4;

/** Hard ceiling for a single core-input LLM call (system + tools + messages + draft). */
export const HARD_MAX_LLM_INPUT_TOKENS = 300_000;

export type ArcadiaMessageMetadata = {
  pinned?: boolean;
};

export type ArcadiaMessageSelection = {
  contextMessages: UIMessage[];
  contextMessageTokens: number;
  messagesToCondense: UIMessage[];
  pinnedCount: number;
  pinnedTokens: number;
  recentCount: number;
  totalThreadMessages: number;
  needsCondensation: boolean;
  idleCompacted: boolean;
};

export function isPinnedContextMessage(message: UIMessage): boolean {
  const metadata = message.metadata as ArcadiaMessageMetadata | undefined;

  return metadata?.pinned === true;
}

/**
 * Text tokens one message adds to the model's history. The server passes
 * `messageTextTokenCountSync` (`lib/chat/token-count`); the composer passes its cached counts.
 * This module imports no tokenizer, so client code can use it.
 */
export type MessageTokenCounter = (message: UIMessage) => number;

export function sumMessagesTokens(messages: UIMessage[], countTokens: MessageTokenCounter): number {
  return messages.reduce((total, message) => total + countTokens(message), 0);
}

/**
 * Select Arcadia history for the next turn:
 * - pinned messages (newest-first trim, capped at 20% of budget)
 * - pending tool interactions (always kept)
 * - recent tail (at least {@link ARCADIA_MIN_RECENT_MESSAGES}; fills remaining budget unless idle)
 * - idle compact: keep all post-gap turns up to budget, plus pins / pending / a short pre-gap
 *   tail; omit older pre-gap turns (summary + get_more_chat_history pointers)
 * - older non-kept messages are candidates for condensation when over the token budget
 *
 * Each message is counted once per call. The composer runs this on every message change, so it
 * passes counts cached per message object.
 */
export function selectArcadiaContextMessages(
  allMessages: UIMessage[],
  options: {
    countTokens: MessageTokenCounter;
    tokenBudget?: number;
    pinnedBudgetRatio?: number;
    minRecentCount?: number;
    /** After a long absence: do not fill the 50k window with older turns. */
    idleCompact?: boolean;
    /** Last trusted activity before the idle gap; later messages stay in the window. */
    idlePreGapLastMs?: number | null;
    /**
     * When idle-compacting, keep a short pre-gap tail (default). Set false after `/compact` /
     * summary boundaries so already-folded turns do not refill the window.
     */
    idleAllowPreGapTail?: boolean;
    /**
     * Persisted `thread_summaries.last_summarized_message_id` from the server. Used as an
     * opaque order marker when trusted timestamps are absent (client HUD compose).
     */
    summarizedThroughMessageId?: string | null;
    /** Always keep these ids (current request). */
    keepMessageIds?: Iterable<string>;
  }
): ArcadiaMessageSelection {
  const tokenBudget = options.tokenBudget ?? ARCADIA_MESSAGE_TOKEN_BUDGET;
  const pinnedBudget = Math.floor(
    tokenBudget * (options.pinnedBudgetRatio ?? ARCADIA_PINNED_BUDGET_RATIO)
  );
  const minRecentCount = options.minRecentCount ?? ARCADIA_MIN_RECENT_MESSAGES;
  const idlePreGapLastMs = options.idlePreGapLastMs ?? null;
  const idleAllowPreGapTail = options.idleAllowPreGapTail !== false;
  const summarizedThroughMessageId = options.summarizedThroughMessageId ?? null;
  const summarizedMarkerIndex = summarizedThroughMessageId
    ? allMessages.findIndex((message) => message.id === summarizedThroughMessageId)
    : -1;
  // A paged client may have only newer messages. A marker outside that page is
  // never evidence that the entire page was already summarized.
  const idleCompact =
    options.idleCompact === true &&
    (!summarizedThroughMessageId || summarizedMarkerIndex >= 0 || idlePreGapLastMs !== null);
  const summarized =
    summarizedMarkerIndex >= 0 ? new Set(allMessages.slice(0, summarizedMarkerIndex + 1)) : null;
  const extraKeepIds = new Set(options.keepMessageIds ?? []);
  const isPostIdleGap = (message: StampedUIMessage): boolean => {
    // Thread order disambiguates equal timestamps and client messages without row clocks.
    if (summarized && !idleAllowPreGapTail) return !summarized.has(message);
    if (idlePreGapLastMs === null) return false;

    const createdAtMs = trustedCreatedAtMs(message.serverCreatedAtMs);

    return createdAtMs !== null && createdAtMs > idlePreGapLastMs;
  };

  const { countTokens } = options;
  const tokensByMessage = new Map<UIMessage, number>();

  for (const message of allMessages) {
    if (!tokensByMessage.has(message)) tokensByMessage.set(message, countTokens(message));
  }
  const tokensFor = (message: UIMessage) => tokensByMessage.get(message) ?? 0;

  const totalThreadMessages = allMessages.length;
  const totalThreadTokens = allMessages.reduce((total, message) => total + tokensFor(message), 0);

  if (totalThreadMessages === 0) {
    return {
      contextMessages: [],
      contextMessageTokens: 0,
      messagesToCondense: [],
      pinnedCount: 0,
      pinnedTokens: 0,
      recentCount: 0,
      totalThreadMessages: 0,
      needsCondensation: false,
      idleCompacted: idleCompact,
    };
  }

  const pinnedChronological = allMessages.filter(isPinnedContextMessage);
  const pinnedNewestFirst = [...pinnedChronological].reverse();

  const keptPinned: UIMessage[] = [];
  let pinnedTokens = 0;

  for (const message of pinnedNewestFirst) {
    const tokens = tokensFor(message);

    if (pinnedTokens + tokens > pinnedBudget && keptPinned.length > 0) {
      break;
    }

    if (tokens > pinnedBudget) {
      continue;
    }

    pinnedTokens += tokens;
    keptPinned.push(message);
  }

  keptPinned.reverse();

  const keptPinnedIds = new Set(keptPinned.map((message) => message.id));
  const mustKeepNonPinned = allMessages.filter((message) => {
    if (keptPinnedIds.has(message.id)) return false;

    return (
      isPendingToolInteractionMessage(message) ||
      (message.id !== undefined && extraKeepIds.has(message.id))
    );
  });
  const mustKeepIds = new Set(mustKeepNonPinned.map((message) => message.id));
  const recentCandidates = allMessages.filter(
    (message) => !keptPinnedIds.has(message.id) && !mustKeepIds.has(message.id)
  );

  const remainingBudget = Math.max(
    0,
    tokenBudget - pinnedTokens - sumMessagesTokens(mustKeepNonPinned, tokensFor)
  );
  const recentTail: UIMessage[] = [];
  let recentTokens = 0;
  // A single long answer can otherwise restore almost the full old window.
  const idleTailBudget = Math.floor(tokenBudget * ARCADIA_PINNED_BUDGET_RATIO);
  let idleTailCount = 0;
  let idleTailTokens = 0;

  for (let index = recentCandidates.length - 1; index >= 0; index -= 1) {
    const message = recentCandidates[index]!;
    const tokens = tokensFor(message);
    const isBelowMinRecent = recentTail.length < minRecentCount;

    if (idleCompact) {
      if (recentTokens + tokens > remainingBudget) break;
      if (summarized?.has(message)) break;
      if (!isPostIdleGap(message)) {
        if (!idleAllowPreGapTail) break;
        if (idleTailCount >= minRecentCount || idleTailTokens + tokens > idleTailBudget) break;
        idleTailCount++;
        idleTailTokens += tokens;
      }
    } else if (!isBelowMinRecent && recentTokens + tokens > remainingBudget) {
      break;
    }

    recentTail.unshift(message);
    recentTokens += tokens;
  }

  const recentTailIds = new Set(recentTail.map((message) => message.id));
  const recentAndRequired = allMessages.filter(
    (message) => mustKeepIds.has(message.id) || recentTailIds.has(message.id)
  );
  const contextMessages = [...keptPinned, ...recentAndRequired];
  const contextMessageTokens = pinnedTokens + sumMessagesTokens(recentAndRequired, tokensFor);
  const keptIds = new Set(contextMessages.map((message) => message.id));
  const messagesToCondense = allMessages.filter((message) => !keptIds.has(message.id));

  const needsCondensation = totalThreadTokens > tokenBudget && messagesToCondense.length > 0;

  return {
    contextMessages,
    contextMessageTokens,
    messagesToCondense,
    pinnedCount: keptPinned.length,
    pinnedTokens,
    recentCount: recentAndRequired.length,
    totalThreadMessages,
    needsCondensation,
    idleCompacted: idleCompact,
  };
}
