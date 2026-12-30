import { getMessages } from "@/data/supabase/chat";
import { claimArcadiaCompaction } from "@/lib/chat/arcadia-compaction-lock";
import { selectArcadiaContextMessages } from "@/lib/chat/arcadia-token-context";
import { messageTextTokenCountSync } from "@/lib/chat/token-count";
import {
  condenseArcadiaContext,
  filterCondenseCandidates,
} from "@/lib/llm/arcadia-context-condenser";
import { createLogger } from "@/lib/logger";

const logger = createLogger("lib/api/run-arcadia-context-condensation.ts");

export type RunArcadiaContextCondensationParams = {
  chatId: string;
  modelId: string;
  memoryGeneration?: number;
};

/**
 * Re-selects condensation candidates and folds older turns into the thread summary.
 * Safe to call from a background job: re-fetches thread state and skips already-summarized messages.
 */
export async function runArcadiaContextCondensation(
  params: RunArcadiaContextCondensationParams
): Promise<void> {
  const { chatId, modelId } = params;
  const startedAt = performance.now();

  const claim = await claimArcadiaCompaction(chatId);

  if (!claim.ok) {
    logger.log("runArcadiaContextCondensation", "Skipped condensation", {
      chatId,
      reason: claim.reason,
    });

    return;
  }

  try {
    const allMessagesResult = await getMessages(chatId);

    if (allMessagesResult.error || !allMessagesResult.data) {
      logger.error("runArcadiaContextCondensation", "Failed to load messages", {
        chatId,
      });

      return;
    }

    const allMessages = allMessagesResult.data;
    const selection = selectArcadiaContextMessages(allMessages, {
      countTokens: messageTextTokenCountSync,
    });

    if (!selection.needsCondensation || selection.messagesToCondense.length === 0) {
      logger.log("runArcadiaContextCondensation", "No condensation needed", { chatId });

      return;
    }

    const messagesToCondense = filterCondenseCandidates({
      lastSummarizedMessageId: claim.lastSummarizedMessageId,
      allMessages,
      messagesToCondense: selection.messagesToCondense,
    });

    if (messagesToCondense.length === 0) {
      logger.log("runArcadiaContextCondensation", "Condensation already up to date", { chatId });

      return;
    }

    const condenseResult = await condenseArcadiaContext({
      claim,
      modelId,
      messagesToCondense,
      memoryGeneration: params.memoryGeneration,
    });

    if (condenseResult.error) {
      logger.error("runArcadiaContextCondensation", "Background condensation failed", {
        chatId,
        error: condenseResult.error,
        condensedMessageCount: messagesToCondense.length,
      });

      return;
    }

    logger.log("runArcadiaContextCondensation", "Background condensation complete", {
      chatId,
      modelId,
      condensedMessageCount: messagesToCondense.length,
      durationMs: Math.round(performance.now() - startedAt),
    });
  } catch {
    logger.error("runArcadiaContextCondensation", "Could not compact this thread");
  } finally {
    await claim.release();
  }
}
