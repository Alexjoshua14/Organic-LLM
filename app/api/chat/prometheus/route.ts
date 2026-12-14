import { openai } from "@ai-sdk/openai";
import {
  streamText,
  UIMessage,
  convertToModelMessages,
  createIdGenerator,
  LanguageModel,
  smoothStream,
} from "ai";

import { createAuthenticatedLlmBudgetHooks, budgetModelId } from "@/lib/plans/llm-budget-hooks";

// import systemPrompt from "@/lib/system-prompt";
import { saveChat } from "@/lib/chat/chat-store";
import { shouldAttemptInitialTitle } from "@/lib/chat/summary-title-cadence";
import { getMessageCount, getThreadHasTitle } from "@/data/supabase/chat";
import { GUARDRAIL_MAX_OUTPUT_TOKENS } from "@/lib/llm/helpers";
import { ensureChatHasTitle } from "@/lib/llm/chat-helpers";
import { createLogger } from "@/lib/logger";
import { getContext } from "@/lib/llm/context";
import { requireLlmChatActor } from "@/lib/api/chat-llm-gate";
import { ChatRequestSchema } from "@/lib/schemas/chat";
import { models, providerModelSlug } from "@/lib/schemas/chat-models";
import { appendTurnSystemTail } from "@/lib/system-prompt/runtime-tail";

// Allow streaming responses up to 30 seconds
export const maxDuration = 30;

const model: LanguageModel = openai(providerModelSlug(models.openai.terra.id));

// const tools = {};

const logger = createLogger(`app/api/chat/prometheus/route.ts`);

export async function POST(req: Request) {
  const authGate = await requireLlmChatActor();

  if (authGate.error != null) {
    return authGate.error;
  }

  let body: unknown;

  try {
    body = await req.json();
  } catch {
    logger.error("POST", "Invalid request body: malformed_json");

    return new Response(JSON.stringify({ error: "Invalid JSON", status: 400 }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const parseResult = ChatRequestSchema.safeParse(body);

  if (!parseResult.success) {
    logger.error("POST", "Invalid request body: validation_failed");

    return new Response(JSON.stringify({ error: "Invalid request body", status: 400 }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { message: incomingMessage, id } = parseResult.data;
  const message = incomingMessage as UIMessage;

  logger.log(
    "POST",
    `Received message metadata: id=${message.id ?? "unknown"} role=${message.role} parts=${message.parts?.length ?? 0}`
  );

  const res = await getContext({ chatId: id, message, persona: "prometheus" });

  if (res.error) {
    logger.error("POST", `Error getting context: ${res.error}`);

    return new Response(JSON.stringify({ error: "Internal server error", status: 500 }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  } else if (res.data === null) {
    logger.error("POST", "Error getting context: Context is null");

    return new Response(JSON.stringify({ error: "Internal server error", status: 500 }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { prompt, messages } = res.data;

  const result = streamText({
    ...(await createAuthenticatedLlmBudgetHooks({
      modelId: budgetModelId(model),
      operation: "/api/chat/prometheus",
    })),
    model: model,
    instructions: appendTurnSystemTail(prompt, {
      modelRoute: budgetModelId(model),
    }).prompt,
    messages: await convertToModelMessages(messages),
    maxOutputTokens: GUARDRAIL_MAX_OUTPUT_TOKENS,
    experimental_transform: smoothStream({
      delayInMs: 20, // optional: defaults to 10ms
      chunking: "word", // optional: defaults to 'word'
    }),
  });

  logger.log("POST", `Stream started, messageCount: ${messages.length}`);

  return result.toUIMessageStreamResponse({
    originalMessages: messages,
    onEnd: async ({ messages }) => {
      const saveResult = await saveChat({ chatId: id, messages });

      if (!saveResult.ok) {
        logger.error("POST", `Error saving chat: ${saveResult.error?.message ?? "unknown error"}`);

        return;
      }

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
    },
    generateMessageId: createIdGenerator({
      prefix: "msg",
      size: 16,
    }),
  });
}
