import { openai, OpenAIProvider } from "@ai-sdk/openai";
import {
  streamText,
  UIMessage,
  convertToModelMessages,
  TypeValidationError,
  createIdGenerator,
  smoothStream,
} from "ai";
import { auth } from "@clerk/nextjs/server";

import { createAuthenticatedLlmBudgetHooks, budgetModelId } from "@/lib/plans/llm-budget-hooks";
import { extractOpsEnvelopeFromText, applyOps } from "@/lib/llm/organicStateProtocol";
import { getState, saveState } from "@/lib/supabase/organicStateStore";
import { checkLlmMessageLimit } from "@/lib/rate-limit/llm";

// import systemPrompt from "@/lib/system-prompt";
import { getContextAndMessagesChatPrompt, saveChat } from "@/lib/chat/chat-store";
import { shouldAttemptInitialTitle } from "@/lib/chat/summary-title-cadence";
import { getMessageCount, getThreadHasTitle } from "@/data/supabase/chat";
import { GUARDRAIL_MAX_OUTPUT_TOKENS } from "@/lib/llm/helpers";
import { ensureChatHasTitle, estimateTokenCount, updateChatSummary } from "@/lib/llm/chat-helpers";
import { createLogger } from "@/lib/logger";
// import SYSTEM_PROMPT from "@/lib/system-prompt";
import SYSTEM_PROMPT from "@/lib/system-prompt";
import { appendTurnSystemTail } from "@/lib/system-prompt/runtime-tail";
import { getSupabaseUserId } from "@/data/supabase/profiles";
import { models, providerModelSlug } from "@/lib/schemas/chat-models";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";

// Allow streaming responses up to 30 seconds
export const maxDuration = 30;

// Limits preprocessing time to stated amount,
const MAX_PREPOCESSING_TIME = 7_000;

// Brute force way to enable/disable extensive logging
const minimize_logging = true;

// const tools = {};

const logger = createLogger(`app/api/chat/route.ts`);

let systemPrompt = SYSTEM_PROMPT;
const model: Parameters<OpenAIProvider>[0] = "gpt-5";

export async function POST(req: Request) {
  const { message, id }: { message: UIMessage; id: string } = await req.json();
  const clerkUser = await auth();

  if (!clerkUser || !clerkUser.userId) {
    return new Response("Unauthorized", { status: 401 });
  }

  const sbUserId = await getSupabaseUserId(clerkUser.userId);

  if (sbUserId.error || sbUserId.data === null) {
    return new Response("User not found in supabase", { status: 404 });
  }

  const planGate = await requirePlanBudget({
    clerkUserId: clerkUser.userId,
    sbUserId: sbUserId.data,
  });

  if (planGate) return planGate;

  const messageLimitResult = await checkLlmMessageLimit(sbUserId.data);

  if (!messageLimitResult.success) {
    return new Response(
      JSON.stringify({
        error: messageLimitResult.error ?? "Too many requests",
      }),
      { status: 429, headers: { "Content-Type": "application/json" } }
    );
  }

  logger.log("POST", `Recieved Message. Processing now...`);

  let validatedMessages: UIMessage[];

  const start_preprocessing_time = performance.now();

  try {
    const start_gather_context_time = performance.now();
    const chatContextPromise = getContextAndMessagesChatPrompt({
      chatId: id,
      limit: 10,
      persona: "spark" as const,
      message,
    });

    const preprocess_limit = setTimeout(() => {
      throw new Error("Preprocessing time limit exceeded");
    }, MAX_PREPOCESSING_TIME);

    const chatContextResult = await chatContextPromise;

    clearTimeout(preprocess_limit);

    if (chatContextResult.error) {
      logger.error("POST", `Error getting chat context: ${chatContextResult.error}`);
      validatedMessages = [message];
    } else {
      validatedMessages = [...(chatContextResult.data?.messages ?? []), message];
      if (chatContextResult.data?.prompt) {
        systemPrompt = chatContextResult.data?.prompt;
      }
      const end_gather_context_time = performance.now();

      logger.log(
        "POST",
        `Time from initial request recieved to gather context complete: ${end_gather_context_time - start_gather_context_time} milliseconds`
      );
    }
  } catch (err) {
    if (err instanceof TypeValidationError) {
      logger.error("POST", "Database messages validation failed");
      validatedMessages = [message];
    } else if (err instanceof Error && err.message === "Preprocessing time limit exceeded") {
      logger.error("POST", "Preprocessing time limit exceeded");
      validatedMessages = [message];
    } else {
      throw err;
    }
  }

  const start_estimate_token_count_time = performance.now();
  const systemPromptTokens = await estimateTokenCount(systemPrompt);
  const end_estimate_token_count_time = performance.now();

  logger.log(
    "POST",
    `Time to estimate token count: ${end_estimate_token_count_time - start_estimate_token_count_time} milliseconds`
  );

  logger.log(
    "POST",
    `
    System Prompt: ${systemPrompt.length} characters\n`,
    `System Prompt ${systemPromptTokens} tokens\n`,
    minimize_logging ? "" : `System Prompt: ${systemPrompt}\n`,
    `\n\n--------------------------------\n\n`,
    `${validatedMessages.length} messages being sent to LLM`
  );

  const end_preprocessing_time = performance.now();

  logger.log(
    "POST",
    `Preprocessing time: ${end_preprocessing_time - start_preprocessing_time} milliseconds`
  );

  logger.log("POST", `Sending messages to LLM...`);
  const start = performance.now();

  const result = streamText({
    ...(await createAuthenticatedLlmBudgetHooks({
      modelId: budgetModelId(openai(providerModelSlug(models.openai.terra.id))),
      operation: "/api/chat/spark",
    })),
    model: openai(providerModelSlug(models.openai.terra.id)),
    messages: await convertToModelMessages(validatedMessages),
    instructions: appendTurnSystemTail(systemPrompt, {
      modelRoute: budgetModelId(openai(providerModelSlug(models.openai.terra.id))),
    }).prompt,
    maxOutputTokens: GUARDRAIL_MAX_OUTPUT_TOKENS,
    tools: {
      web_search_preview: openai.tools.webSearchPreview({}),
    },
    experimental_transform: smoothStream({
      delayInMs: 20, // optional: defaults to 10ms
      chunking: "word", // optional: defaults to 'word'
    }),
  });

  const end = performance.now();

  logger.log("POST", `Messages sent to LLM in ${end - start} milliseconds returning stream now...`);

  // logger.log("POST", `Result: ${JSON.stringify(result)}`);

  return result.toUIMessageStreamResponse({
    originalMessages: validatedMessages,
    messageMetadata: ({ part }) => {
      switch (part.type) {
        case "start":
          return {
            createdAt: new Date().getTime(),
            model: model,
          };
        case "finish":
          logger.log(
            "POST",
            `Finish message: type=${part.type}, totalTokens=${part.totalUsage?.totalTokens ?? "—"}`
          );

          return {
            totalTokens: part.totalUsage?.totalTokens ?? undefined,
          };
      }
    },
    onEnd: async ({ messages }) => {
      await saveChat({ chatId: id, messages });

      const messageCountResult = await getMessageCount(id);
      const threadHasTitleResult = await getThreadHasTitle(id);
      const persistedMessageCount = messageCountResult.data ?? messages.length;
      const threadAlreadyHasTitle = threadHasTitleResult.data === true;

      if (
        shouldAttemptInitialTitle({
          persistedMessageCount,
          threadAlreadyHasTitle,
        })
      ) {
        void ensureChatHasTitle(id);
      }
      await updateChatSummary(id);

      // Process organic state operations from the final assistant message
      const lastMessage = messages[messages.length - 1];
      const endStream = performance.now();

      logger.log(
        "POST",
        `Time from initial request recieved to stream complete: ${endStream - start} milliseconds`
      );

      /** Ensure this only run on AI messages */
      if (lastMessage.role === "assistant") {
        // Convert the message content to string - UIMessage content can be string or array
        const assistantText = lastMessage.parts
          .filter((part) => part.type === "text")
          .map((part) => part.text)
          .join("");

        logger.log("POST", `Processing message for ops, length: ${assistantText.length}`);

        const startOps = performance.now();

        const env = extractOpsEnvelopeFromText(assistantText);

        if (env) {
          logger.log("POST", `Extracted ops envelope, op count: ${env.ops?.length ?? 0}`);
          const current = await getState(id);
          const next = await applyOps(current, env);

          await saveState(id, next);
        }
        const endOps = performance.now();

        logger.log("POST", `Ops processed in ${endOps - startOps} milliseconds`);

        logger.log("POST", "--------------------------------");
        logger.log("POST", `OPS_ENV_EXTRACTED op count: ${env?.ops?.length ?? 0}`);
        logger.log("POST", "--------------------------------");

        logger.log(
          "POST",
          `Time from stream complete to ops processed: ${endOps - endStream} milliseconds`
        );
      }
      const endOnFinish = performance.now();

      logger.log(
        "POST",
        `Time from initial request recieved to stream's onFinish complete: ${endOnFinish - start} milliseconds`
      );
    },
    generateMessageId: createIdGenerator({
      prefix: "msg",
      size: 16,
    }),
  });
}
