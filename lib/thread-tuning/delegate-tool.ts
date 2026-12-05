import "server-only";

import type { GatewayProviderOptions } from "@ai-sdk/gateway";
import type { DelegateLane } from "./model-profiles";

import { generateText, tool } from "ai";
import { z } from "zod";

import { DELEGATE_TOOL_NAME, delegateModelsByLane } from "./brief";

import { createLogger } from "@/lib/logger";
import { createLlmBudgetHooks } from "@/lib/plans/llm-budget-hooks";
import { gatewayAttribution } from "@/lib/usage/gateway-attribution";

const logger = createLogger("lib/thread-tuning/delegate-tool.ts");

/** Delegates return material, not essays: the core model writes the answer. */
const MAX_OUTPUT_TOKENS: Record<DelegateLane, number> = {
  fast: 800,
  balanced: 1_200,
  code: 2_000,
  deep: 2_000,
};

const DELEGATE_SYSTEM = `You are a delegate model inside Organic LLM. Another model (the thread's core model) handed you one task. Do exactly that task and return only the material it asked for: no greetings, no meta commentary, no questions back. If the task is impossible with what you were given, say so in one line.`;

/**
 * `delegate_to_model`: lets a tuned thread's core model hand one bounded task to a cheaper or
 * stronger model. A one-shot call with no tools, the owner's plan budget and ZDR setting, and
 * the line of thought as its only shared context.
 */
export function createDelegateToModelTool(params: {
  coreModelId: string;
  lineOfThought: string;
  ownerId: string;
  clerkUserId: string;
  zeroDataRetention: boolean;
}) {
  const lanes = delegateModelsByLane(params.coreModelId);
  const allowed = new Map(
    Object.entries(lanes).flatMap(([lane, models]) => models.map((m) => [m.id, lane] as const))
  );
  const laneNames = (Object.keys(lanes) as DelegateLane[]).filter((lane) => lanes[lane].length > 0);

  return {
    [DELEGATE_TOOL_NAME]: tool({
      description:
        "Hand one bounded task to another model and get its output back. Lanes: fast (cheap extraction, summaries, reformatting), balanced (routine drafts), code (self-contained code), deep (second opinion or hard reasoning). Pick the cheapest lane that can do the task well.",
      inputSchema: z.object({
        lane: z.enum(laneNames as [DelegateLane, ...DelegateLane[]]),
        model: z
          .string()
          .max(120)
          .optional()
          .describe("Optional model id within the lane; defaults to the lane's cheapest."),
        task: z.string().min(1).max(4_000).describe("What the delegate must do, stated fully."),
        context: z
          .string()
          .max(16_000)
          .optional()
          .describe("Only the material the delegate needs. It cannot see this thread."),
      }),
      execute: async ({ lane, model, task, context }) => {
        const modelId =
          model && allowed.get(model) === lane ? model : (lanes[lane][0]?.id ?? undefined);

        if (!modelId) return { error: `No model is available in the ${lane} lane.` };

        try {
          const result = await generateText({
            ...createLlmBudgetHooks({
              ownerId: params.ownerId,
              clerkUserId: params.clerkUserId,
              modelId,
              operation: "thread-delegate",
              route: "/api/chat",
            }),
            model: modelId,
            instructions: `${DELEGATE_SYSTEM}\n\nThe thread's line of thought: ${params.lineOfThought}`,
            prompt: context ? `${task}\n\n<material>\n${context}\n</material>` : task,
            maxOutputTokens: MAX_OUTPUT_TOKENS[lane],
            providerOptions: {
              gateway: {
                zeroDataRetention: params.zeroDataRetention,
                ...gatewayAttribution({ userId: params.ownerId, operation: "thread-delegate" }),
              } satisfies GatewayProviderOptions,
            },
          });

          return {
            model: modelId,
            lane,
            text: result.text,
            usage: {
              inputTokens: result.usage.inputTokens ?? 0,
              outputTokens: result.usage.outputTokens ?? 0,
            },
          };
        } catch (error) {
          logger.error("delegate", "Delegate call failed", {
            modelId,
            lane,
            err: error instanceof Error ? error.name : "unknown",
          });

          return { error: "The delegate model could not finish. Continue without it." };
        }
      },
    }),
  };
}
