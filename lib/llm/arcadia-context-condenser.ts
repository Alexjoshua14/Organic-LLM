import "server-only";

import type { ArcadiaCompactionLease } from "@/lib/chat/arcadia-compaction-lock";
import type { Result } from "@/types";

import { convertToModelMessages, generateText, type UIMessage } from "ai";

import { getThreadOwnerContext } from "@/data/supabase/chat";
import { appendCompactGuidanceToInstructions } from "@/lib/chat/arcadia-manual-compaction";
import { guardMemoryDispatch } from "@/lib/memory/lifecycle/dispatch";
import { memoryPermit } from "@/lib/memory/lifecycle/authority";
import { eligibleDerivative, eligibleSummaryMessages } from "@/lib/memory/lifecycle/derivatives";
import { saveArcadiaSummary } from "@/lib/chat/save-arcadia-summary";
import { decryptFromStorage } from "@/lib/crypto/message-encryption";
import { convertToolCallsToTextForSummarizer } from "@/lib/llm/summarizer-message-format";
import { GUARDRAIL_MAX_OUTPUT_TOKENS } from "@/lib/llm/helpers";
import { estimateTokenCount } from "@/lib/llm/chat-helpers";
import { createLlmBudgetHooks } from "@/lib/plans/llm-budget-hooks";
import { recordLlmCall } from "@/lib/llm/metrics";
import { createLogger } from "@/lib/logger";
import { supabaseServer } from "@/lib/supabase/server";

const logger = createLogger("lib/llm/arcadia-context-condenser.ts");

const InitialCondenserSystemPrompt = `
You are Organic LLM's conversation condenser.
Summarize the provided messages into ONE clear paragraph (2–4 sentences, under 600 tokens).
Include: main objectives/tasks, important decisions or open questions, and the current focus/next step.
Be concise, neutral, and output plain text only.
`;

const UpdateCondenserSystemPrompt = `
You are Organic LLM's conversation condenser.
Update the previous summary by integrating the NEW messages provided.
Produce ONE clear paragraph (2–4 sentences, under 600 tokens) that preserves key details from the prior summary while adding new information.
Include: objectives/tasks, decisions or questions, and current focus/next step.
Be concise, neutral, and output plain text only.

Previous summary:
{{conversationSummary}}
`;

function decryptThreadSummary(summaryText: string, ownerId: string, chatId: string) {
  return decryptFromStorage(summaryText, {
    userId: ownerId,
    threadId: chatId,
    fieldName: "thread_summaries.summary_text",
  });
}

export type CondenseArcadiaContextParams = {
  claim: ArcadiaCompactionLease;
  memoryGeneration?: number;
  modelId: string;
  messagesToCondense: UIMessage[];
  /**
   * Optional one-off `/compact` guidance. Appended under the normal condenser instructions for
   * this call only; never replaces system or security rules.
   */
  oneOffGuidance?: string;
};

/**
 * Fold older Arcadia messages into the encrypted thread summary using the active chat model
 * (same model as the turn) to maximize provider prompt-cache reuse.
 */
export async function condenseArcadiaContext(
  params: CondenseArcadiaContextParams
): Promise<Result<"saved" | "mirror_failed", string>> {
  const { claim, modelId, messagesToCondense, oneOffGuidance } = params;
  const { chatId } = claim;

  const lastMessageId = messagesToCondense.at(-1)?.id;

  if (!lastMessageId) return { data: null, error: "Missing condensed message id" };

  const threadOwnerContext = await getThreadOwnerContext(chatId);

  if (threadOwnerContext.error || !threadOwnerContext.data) {
    return {
      data: null,
      error: "Thread owner not found",
    };
  }

  const ownerId = threadOwnerContext.data.ownerId;
  const fence = await memoryPermit(ownerId);

  if (
    !fence ||
    (params.memoryGeneration !== undefined && params.memoryGeneration !== fence.generation)
  )
    return { data: null, error: "Memory is off or changed. Refresh before compacting." };
  let existingSummary: string;

  try {
    existingSummary =
      (await eligibleDerivative(
        ownerId,
        `summary:${chatId}`,
        decryptThreadSummary(claim.encryptedSummary, ownerId, chatId)
      )) ?? "";
  } catch {
    return { data: null, error: "Cannot read the previous summary" };
  }

  if (!fence.generation && claim.lastSummarizedMessageId && !existingSummary.trim()) {
    return { data: null, error: "Previous summary is missing" };
  }

  const eligible = await eligibleSummaryMessages(chatId, messagesToCondense, fence);

  if (!eligible.length)
    return { data: null, error: "No eligible messages since the last memory change." };
  const messagesForSummary = convertToolCallsToTextForSummarizer(eligible);
  const modelMessages = await convertToModelMessages(messagesForSummary);

  const basePrompt = existingSummary?.trim().length
    ? UpdateCondenserSystemPrompt.replace("{{conversationSummary}}", () => existingSummary.trim())
    : InitialCondenserSystemPrompt;
  const systemPrompt = appendCompactGuidanceToInstructions(basePrompt, oneOffGuidance ?? "");

  const condenseStart = performance.now();

  let summaryText: string;

  try {
    const result = await generateText({
      model: modelId,
      ...guardMemoryDispatch(
        ownerId,
        fence,
        createLlmBudgetHooks({ ownerId, modelId, operation: "arcadia-context-condense" })
      ),
      instructions: systemPrompt,
      temperature: 0.2,
      messages: modelMessages,
      maxOutputTokens: GUARDRAIL_MAX_OUTPUT_TOKENS,
    });

    recordLlmCall({
      model: modelId,
      usage: result.usage,
      durationMs: performance.now() - condenseStart,
      metadata: { operation: "arcadia-context-condense", contextId: chatId },
    });

    summaryText = result.text?.trim() ?? "";
  } catch {
    logger.error("condenseArcadiaContext", "Condensation failed");

    return { data: null, error: "Condensation failed" };
  }

  if (!summaryText) {
    return {
      data: null,
      error: "Condensation produced an empty summary",
    };
  }

  const summaryTokens = (await estimateTokenCount(summaryText)) ?? 600;
  const outcome = await saveArcadiaSummary({
    claim,
    fence,
    ownerId,
    summaryText,
    summaryTokens,
    lastMessageId,
  });

  if (outcome === "failed") return { data: null, error: "Could not save the summary" };

  logger.log("condenseArcadiaContext", "Arcadia context condensed", {
    chatId,
    modelId,
    condensedMessageCount: messagesToCondense.length,
    summaryTokens,
  });

  return { data: outcome, error: null };
}

export async function getLastSummarizedMessageId(chatId: string): Promise<string | null> {
  const sb = await supabaseServer();
  const { data, error } = await sb
    .from("thread_summaries")
    .select("last_summarized_message_id")
    .eq("thread_id", chatId)
    .maybeSingle();

  if (error || !data?.last_summarized_message_id) {
    return null;
  }

  return data.last_summarized_message_id;
}

/**
 * Drops messages already folded into the persisted summary (by last_summarized_message_id).
 */
export function filterCondenseCandidates(params: {
  lastSummarizedMessageId: string | null;
  allMessages: UIMessage[];
  messagesToCondense: UIMessage[];
}): UIMessage[] {
  const { lastSummarizedMessageId, allMessages, messagesToCondense } = params;

  if (!lastSummarizedMessageId) return messagesToCondense;

  const markerIndex = allMessages.findIndex((message) => message.id === lastSummarizedMessageId);

  // A missing marker can mean a truncated history. Never move the boundary backwards.
  if (markerIndex === -1) return [];

  const fresh = new Set(allMessages.slice(markerIndex + 1).map((message) => message.id));

  return messagesToCondense.filter((message) => fresh.has(message.id));
}
