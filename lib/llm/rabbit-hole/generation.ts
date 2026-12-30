import "server-only";

import type { RabbitHoleMemoryAccess } from "@/lib/rabbit-holes/memory-access";

import { generateObject, generateText, type LanguageModel } from "ai";
import { z } from "zod";
import { openai } from "@ai-sdk/openai";

import {
  createAuthenticatedLlmBudgetHooks,
  createOwnerLlmBudgetHooks,
  budgetModelId,
} from "@/lib/plans/llm-budget-hooks";
import {
  RabbitHoleAIResponse,
  RabbitHoleAIResponseSchema,
  RabbitHoleBranchSuggestionSchema,
  RabbitHoleSourceAnalysisSchema,
} from "@/lib/schemas/rabbitHoleSchemas";
import { Result } from "@/types";
import { createLogger } from "@/lib/logger";
import { assertRabbitHoleMemoryCurrent } from "@/lib/rabbit-holes/memory-access";
import {
  BRANCH_SUGGESTIONS_SYSTEM_PROMPT,
  CREATE_TITLE_SYSTEM_PROMPT,
  QUICK_PREVIEW_SYSTEM_PROMPT,
  SOURCE_ANALYSIS_SYSTEM_PROMPT,
} from "@/lib/system-prompt/rabbit-hole";
import { models, providerModelSlug } from "@/lib/schemas/chat-models";

/** Optional usage from AI SDK (generateText / generateObject). */
type LanguageModelUsage = {
  inputTokens?: number;
  outputTokens?: number;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  reasoningTokens?: number;
};

const logger = createLogger("lib/llm/rabbit-hole/generation.ts");

// Used for Core content generation
const model = openai(providerModelSlug(models.openai.sol.id));

// Used for Branch suggestions
const quickModel = openai(providerModelSlug(models.openai.luna.id));

// Used for Preview
const rapidModel = openai(providerModelSlug(models.openai.luna.id));

// Parameters for invoking the LLM for Rabbit Hole objects with consistent logging.
type GenerateRabbitHoleObjectParams = {
  logContext: string;
  startMessage: string;
  durationMessageBuilder: (durationMs: number) => string;
  keyTakeawayLabel: string;
  systemPrompt: string;
  prompt: string;
  temperature?: number;
  /** Supabase profile id. When set, budget hooks do not call auth() (background `after()`). */
  ownerId?: string | null;
  memory?: RabbitHoleMemoryAccess | null;
};

async function rabbitHoleBudgetHooks(modelForBudget: LanguageModel, ownerId?: string | null) {
  const modelId = budgetModelId(modelForBudget);
  const operation = "llm/rabbit-hole/generation";

  if (ownerId) {
    return createOwnerLlmBudgetHooks({ ownerId, modelId, operation });
  }

  return createAuthenticatedLlmBudgetHooks({ modelId, operation });
}

/**
 * Shared helper to call the LLM and log timing/usage consistently.
 * @param params Parameters controlling logging, prompt, and temperature.
 * @returns Result payload containing the parsed object.
 */
export async function generateRabbitHoleObject<_T>({
  logContext,
  startMessage,
  durationMessageBuilder,
  systemPrompt,
  prompt,
  temperature,
  ownerId,
  memory,
}: GenerateRabbitHoleObjectParams): Promise<Result<RabbitHoleAIResponse>> {
  logger.log(logContext, startMessage);
  const aiResponseGenerationStart = performance.now();

  const hooks = await rabbitHoleBudgetHooks(model, ownerId);

  await assertRabbitHoleMemoryCurrent(memory);
  const { object, usage } = await generateObject({
    ...hooks,
    ...(memory && { maxRetries: 0 }),
    model,
    instructions: systemPrompt,
    prompt,
    schema: RabbitHoleAIResponseSchema,
    maxOutputTokens: 7000,
    ...(temperature !== undefined ? { temperature } : {}),
  });

  await assertRabbitHoleMemoryCurrent(memory);
  const aiResponseGenerationEnd = performance.now();
  const durationMs = aiResponseGenerationEnd - aiResponseGenerationStart;

  logger.log(logContext, durationMessageBuilder(durationMs));

  if (usage) {
    logger.log(
      logContext,
      `AI usage: input tokens=${usage.inputTokens ?? "?"}, reasoning tokens=${usage.outputTokenDetails.reasoningTokens ?? "?"}, output tokens=${usage.outputTokens ?? "?"}, total tokens=${usage.totalTokens ?? "?"}`
    );
  }

  return { data: object, error: null };
}

type GenerateSourceAnalysisParams = {
  prompt: string;
  ownerId?: string | null;
};

/**
 * Run the source analysis model with consistent schema and temperature.
 * @param params.prompt Fully assembled prompt for source analysis.
 * @returns Parsed analysis object and usage metadata.
 */
export async function generateSourceAnalysis({
  prompt,
  ownerId,
}: GenerateSourceAnalysisParams): Promise<any> {
  const { object, usage } = await generateObject({
    ...(await rabbitHoleBudgetHooks(model, ownerId)),
    model,
    instructions: SOURCE_ANALYSIS_SYSTEM_PROMPT,
    prompt,
    schema: RabbitHoleSourceAnalysisSchema.omit({ originalUrl: true }),
    temperature: 0.7,
  });

  return { object, usage };
}

type GenerateQuickPreviewParams = {
  prompt: string;
  ownerId?: string | null;
};

/**
 * Run the lightweight preview model for fast summaries.
 * @param params.prompt Prompt text to summarize quickly.
 * @returns Trimmed preview text.
 */
export async function generateQuickPreviewLLM({
  prompt,
  ownerId,
}: GenerateQuickPreviewParams): Promise<{ text: string }> {
  const res = await generateText({
    ...(await rabbitHoleBudgetHooks(rapidModel, ownerId)),
    model: rapidModel,
    instructions: QUICK_PREVIEW_SYSTEM_PROMPT,
    prompt,
    maxOutputTokens: 400,
  });

  return { text: res.text.trim() };
}

type GenerateBranchSuggestionsParams = {
  context: string;
  rootQuestion?: string;
  pathHistory?: string;
  temperature?: number;
  ownerId?: string | null;
  memory?: RabbitHoleMemoryAccess | null;
};

/**
 * Generate branch suggestions for a Rabbit Hole exploration.
 * @param params.context Context about the current topic/node to generate branches from.
 * @param params.rootQuestion Optional root question for the exploration.
 * @param params.pathHistory Optional path history showing the exploration so far.
 * @param params.temperature Optional temperature for generation (default: 0.7).
 * @returns Result containing an array of branch suggestions.
 */
export async function generateBranchSuggestions({
  context,
  rootQuestion,
  pathHistory,
  temperature = 0.7,
  ownerId,
  memory,
}: GenerateBranchSuggestionsParams): Promise<
  Result<z.infer<typeof RabbitHoleBranchSuggestionSchema>[]> & {
    usage?: LanguageModelUsage;
  }
> {
  const logContext = "generateBranchSuggestions";

  logger.log(logContext, "Generating branch suggestions");

  const generationStart = performance.now();

  try {
    let prompt = `Generate interesting branch suggestions for exploring: ${context}`;

    if (rootQuestion) {
      prompt += `\n\nRoot question: ${rootQuestion}`;
    }

    if (pathHistory) {
      prompt += `\n\nExploration path so far: ${pathHistory}`;
    }

    prompt +=
      "\n\nGenerate 5-10 diverse, intriguing branch suggestions that represent natural next steps in this exploration.";

    const hooks = await rabbitHoleBudgetHooks(quickModel, ownerId);

    await assertRabbitHoleMemoryCurrent(memory);
    const { object, usage } = await generateObject({
      ...hooks,
      ...(memory && { maxRetries: 0 }),
      model: quickModel,
      instructions: BRANCH_SUGGESTIONS_SYSTEM_PROMPT,
      prompt,
      output: "array",
      // Strict response schemas require every property. The stored suggestion schema
      // keeps shortDescription optional; this generation schema does not.
      schema: z.object({
        id: z.string().min(1),
        label: z.string().min(1),
        shortDescription: z.string(),
      }),
      temperature,
    });

    await assertRabbitHoleMemoryCurrent(memory);
    const generationEnd = performance.now();
    const durationMs = generationEnd - generationStart;

    logger.log(
      logContext,
      `Branch suggestions generated in ${durationMs.toFixed(2)} ms (${object.length} suggestions)`
    );

    if (usage) {
      logger.log(
        logContext,
        `AI usage: input tokens=${usage.inputTokens ?? "?"}, reasoning tokens=${usage.outputTokenDetails.reasoningTokens ?? "?"}, output tokens=${usage.outputTokens ?? "?"}, total tokens=${usage.totalTokens ?? "?"}`
      );
    }

    return {
      data: object.map((suggestion) => ({
        ...suggestion,
        shortDescription: suggestion.shortDescription.trim().slice(0, 200),
      })),
      error: null,
      usage: usage ?? undefined,
    };
  } catch (err) {
    logger.error(logContext, "Error generating branch suggestions");

    return {
      data: null,
      error: err instanceof Error ? err : new Error("Unknown error"),
    };
  }
}

export async function generateTitle({
  html,
  ownerId,
}: {
  html: string;
  ownerId?: string | null;
}): Promise<Result<string> & { usage?: LanguageModelUsage }> {
  let res;

  try {
    res = await generateText({
      ...(await rabbitHoleBudgetHooks(quickModel, ownerId)),
      model: quickModel,
      instructions: CREATE_TITLE_SYSTEM_PROMPT,
      prompt: html,
      maxOutputTokens: 80,
    });

    logger.log("generateTitle", `Title generated: ${res.text.trim()}`);
  } catch (error) {
    logger.error("generateTitle", `Error generating title: ${error}`);

    return {
      data: null,
      error: error instanceof Error ? error : new Error("Unknown error"),
    };
  }

  return {
    data: res.text.trim(),
    error: null,
    usage: res.usage ?? undefined,
  };
}
