import "server-only";

import type { LanguageModel } from "ai";

import { KNOWLEDGE_GATEWAY_PROVIDER_OPTIONS } from "@/lib/knowledge/gateway-options";
import { budgetModelId, createLlmBudgetHooks } from "@/lib/plans/llm-budget-hooks";
import { gatewayAttribution } from "@/lib/usage/gateway-attribution";

/**
 * For a single, tool-free call after the route resolves the owner and passes
 * requirePlanBudget. The SDK awaits onStepEnd even for a malformed result.
 * Use the same profile and operation in the ledger and at the Gateway.
 */
export function strataCallOptions(args: {
  ownerId: string;
  model: LanguageModel;
  operation: string;
  route: string;
  signal?: AbortSignal;
}) {
  const { ownerId, model, operation, route, signal } = args;
  const { onStepFinish, spend } = createLlmBudgetHooks({
    ownerId,
    modelId: budgetModelId(model),
    operation,
    route,
  });

  return {
    // The route has already checked the plan, so only swap in the metered model here.
    prepareStep: (step: { model: LanguageModel }) => ({ model: spend.model(step.model) }),
    onStepEnd: onStepFinish,
    abortSignal: signal,
    maxRetries: 1,
    providerOptions: {
      gateway: {
        ...KNOWLEDGE_GATEWAY_PROVIDER_OPTIONS.gateway,
        ...gatewayAttribution({ userId: ownerId, operation }),
      },
    },
  };
}
