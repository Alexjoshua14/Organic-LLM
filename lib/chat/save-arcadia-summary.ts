import "server-only";

import type { ArcadiaCompactionLease } from "@/lib/chat/arcadia-compaction-lock";

import { updateConversationSummary } from "@/data/supabase/chat";
import { encryptForStorage } from "@/lib/crypto/message-encryption";
import { createLogger } from "@/lib/logger";

const logger = createLogger("lib/chat/save-arcadia-summary.ts");

/**
 * The primary summary and history boundary must advance together. The list preview
 * has different authenticated data and must go through its own encryption path.
 * A mirror failure never rolls back the boundary or starts another paid call.
 */
export async function saveArcadiaSummary({
  claim,
  ownerId,
  summaryText,
  summaryTokens,
  lastMessageId,
}: {
  claim: ArcadiaCompactionLease;
  ownerId: string;
  summaryText: string;
  summaryTokens: number;
  lastMessageId: string;
}): Promise<"saved" | "mirror_failed" | "failed"> {
  if (!summaryText.trim() || !lastMessageId) return "failed";

  try {
    const encrypted = encryptForStorage(summaryText, {
      userId: ownerId,
      threadId: claim.chatId,
      fieldName: "thread_summaries.summary_text",
    });
    const saved = await claim.save({
      summary_text: encrypted,
      summary_tokens: summaryTokens,
      last_summarized_message_id: lastMessageId,
      last_summarized_at: new Date().toISOString(),
    });

    if (!saved) return "failed";
  } catch {
    return "failed";
  }

  try {
    const result = await updateConversationSummary(claim.chatId, summaryText, ownerId);

    if (result.ok) return "saved";
  } catch {
    // Database and encryption errors can include private fields. Log only the outcome.
  }

  logger.error("saveArcadiaSummary", "Summary saved, but the thread preview could not be updated");

  return "mirror_failed";
}
