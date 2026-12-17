import { getMessages } from "@/data/supabase/chat";
import { claimArcadiaCompaction } from "@/lib/chat/arcadia-compaction-lock";
import {
  arcadiaForceCompactSelectionOptions,
  boundArcadiaCompactGuidance,
  isArcadiaCompactNoop,
} from "@/lib/chat/arcadia-manual-compaction";
import { selectArcadiaContextMessages } from "@/lib/chat/arcadia-token-context";
import { messageTextTokenCountSync } from "@/lib/chat/token-count";
import {
  condenseArcadiaContext,
  filterCondenseCandidates,
} from "@/lib/llm/arcadia-context-condenser";
import { createLogger } from "@/lib/logger";

const logger = createLogger("lib/api/run-arcadia-manual-compaction.ts");

export type RunArcadiaManualCompactionParams = {
  chatId: string;
  modelId: string;
  /** Optional trailing `/compact` text; bounded and single-use. */
  guidance?: string;
};

export type ArcadiaManualCompactionResult =
  | { status: "compacted"; condensedMessageCount: number; previewUpdated: boolean }
  | { status: "noop"; reason: "nothing_to_fold" | "already_up_to_date" }
  | { status: "busy" }
  | { status: "error"; error: string };

/**
 * Owner-triggered `/compact`: force-select a compact keep set, fold older turns into the
 * existing thread summary (same condenser as background), with optional one-off guidance.
 */
export async function runArcadiaManualCompaction(
  params: RunArcadiaManualCompactionParams
): Promise<ArcadiaManualCompactionResult> {
  const { chatId, modelId } = params;
  const guidance = boundArcadiaCompactGuidance(params.guidance);
  const startedAt = performance.now();

  const claim = await claimArcadiaCompaction(chatId);

  if (!claim.ok) {
    return claim.reason === "busy"
      ? { status: "busy" }
      : { status: "error", error: "Cannot check the compaction lease" };
  }

  try {
    const allMessagesResult = await getMessages(chatId);

    if (allMessagesResult.error || !allMessagesResult.data) {
      return {
        status: "error",
        error: "Failed to load messages",
      };
    }

    const allMessages = allMessagesResult.data;

    if (allMessages.length === 0) {
      return { status: "noop", reason: "nothing_to_fold" };
    }

    const selection = selectArcadiaContextMessages(allMessages, {
      countTokens: messageTextTokenCountSync,
      ...arcadiaForceCompactSelectionOptions(),
    });

    if (isArcadiaCompactNoop(selection.messagesToCondense)) {
      return { status: "noop", reason: "nothing_to_fold" };
    }

    if (
      claim.lastSummarizedMessageId &&
      !allMessages.some((row) => row.id === claim.lastSummarizedMessageId)
    ) {
      return { status: "error", error: "Summary boundary is outside the loaded history" };
    }

    const messagesToCondense = filterCondenseCandidates({
      lastSummarizedMessageId: claim.lastSummarizedMessageId,
      allMessages,
      messagesToCondense: selection.messagesToCondense,
    });

    if (messagesToCondense.length === 0) {
      return { status: "noop", reason: "already_up_to_date" };
    }

    const condenseResult = await condenseArcadiaContext({
      claim,
      modelId,
      messagesToCondense,
      oneOffGuidance: guidance || undefined,
    });

    if (condenseResult.error || condenseResult.data === null) {
      return {
        status: "error",
        error: condenseResult.error ?? "Condensation failed",
      };
    }

    logger.log("runArcadiaManualCompaction", "Manual compaction complete", {
      chatId,
      modelId,
      condensedMessageCount: messagesToCondense.length,
      hadGuidance: guidance.length > 0,
      durationMs: Math.round(performance.now() - startedAt),
    });

    return {
      status: "compacted",
      condensedMessageCount: messagesToCondense.length,
      previewUpdated: condenseResult.data === "saved",
    };
  } catch {
    return { status: "error", error: "Could not compact this thread" };
  } finally {
    await claim.release();
  }
}
