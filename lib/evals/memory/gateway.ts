import "server-only";

import type { AdminContext } from "@/lib/admin/require-admin";
import type { Dispatch } from "./dispatch";

import { gateway, GatewayError } from "@ai-sdk/gateway";
import { APICallError, experimental_decide, generateText, Output } from "ai";

import { meteredReviewers } from "./dispatch";
import { AssessmentSchema, LIBRARIAN_INSTRUCTIONS, QUESTIONS } from "./reviewers";
import { evaluateFictionalSuite } from "./suite";

import { requireAdmin } from "@/lib/admin/require-admin";
import { createLlmBudgetHooks } from "@/lib/plans/llm-budget-hooks";

const request: Dispatch["request"] = async ({
  modelId,
  providerOptions,
  evidence,
  signal,
  stage,
}) => {
  const options = {
    providerOptions,
    abortSignal: signal,
    maxRetries: 0,
    telemetry: { isEnabled: false, recordInputs: false, recordOutputs: false },
  };

  if (stage === "screen") {
    const result = await experimental_decide({
      ...options,
      model: gateway.decisionModel(modelId),
      state: evidence,
      questions: QUESTIONS,
    });

    return {
      usage: {
        inputTokenDetails: {
          noCacheTokens: undefined,
          cacheReadTokens: undefined,
          cacheWriteTokens: undefined,
        },
        outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
        ...result.usage,
      },
      providerMetadata: result.providerMetadata,
      read: () => result.answers,
    };
  }

  const result = await generateText({
    ...options,
    model: gateway.languageModel(modelId),
    output: Output.object({ schema: AssessmentSchema }),
    instructions: LIBRARIAN_INSTRUCTIONS,
    prompt: evidence,
    maxOutputTokens: 256,
  });

  return {
    usage: result.usage,
    providerMetadata: result.providerMetadata,
    read: () => result.output,
  };
};

/** The only network entry. No caller-specified evidence or model, even for admins. */
export function runGatewayEvaluation(input: {
  id: string;
  actor: AdminContext;
  signal?: AbortSignal;
}) {
  const { id, actor, signal } = input;
  const reviewers = meteredReviewers({
    request,
    retryable: (error) =>
      (APICallError.isInstance(error) || GatewayError.isInstance(error)) &&
      error.isRetryable === true,
    async authorize(modelId) {
      const current = await requireAdmin();

      if (
        !current ||
        current.sbUserId !== actor.sbUserId ||
        current.clerkUserId !== actor.clerkUserId
      ) {
        throw new Error("Administrator access required");
      }
      const hooks = createLlmBudgetHooks({
        ownerId: current.sbUserId,
        clerkUserId: current.clerkUserId,
        modelId,
        operation: "memory-evaluation",
        route: "/api/admin/memory-evals",
        surface: "other",
      });

      await hooks.prepareStep();

      return hooks.onStepFinish;
    },
  });

  return evaluateFictionalSuite({ id, mode: "gateway", signal }, reviewers);
}
