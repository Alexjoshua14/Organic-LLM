import type { LanguageModelUsage } from "ai";
import type { GatewayProviderOptions } from "@ai-sdk/gateway";
import type { RunCall, Usage, WorkCall } from "./run-assistance";

import { generateText, Output } from "ai";

import { KNOWLEDGE_GATEWAY_PROVIDER_OPTIONS } from "@/lib/knowledge/gateway-options";
import { buildEffortProviderOptions } from "@/lib/schemas/chat-effort";
import { readGatewayBilledCostUsd } from "@/lib/usage/gateway-attribution";
import { computeUsageCostUsd, listedModelCost } from "@/lib/rate-limit/llm-cost";

export function callUsage(model: string, usage: LanguageModelUsage, metadata: unknown): Usage {
  const billed = readGatewayBilledCostUsd(metadata);
  const canEstimate =
    listedModelCost(model) && usage.inputTokens != null && usage.outputTokens != null;

  return {
    inputTokens: usage.inputTokens ?? null,
    cachedInputTokens: usage.inputTokenDetails?.cacheReadTokens ?? null,
    outputTokens: usage.outputTokens ?? null,
    costUsd: billed ?? (canEstimate ? computeUsageCostUsd(model, usage) : null),
    basis: billed !== undefined ? "billed" : canEstimate ? "estimated" : "unavailable",
  };
}

type CallHooks = {
  providerOptions: { gateway: Pick<GatewayProviderOptions, "tags" | "user" | "zeroDataRetention"> };
  onStepEnd: (step: { usage: LanguageModelUsage; providerMetadata?: unknown }) => Promise<void>;
};

/** The app supplies its budget ledger hooks. The opt-in synthetic evaluation
 * uses the same call construction, schemas, model settings and privacy policy. */
export function gatewayRunner(hooks: (call: WorkCall) => CallHooks): RunCall {
  return async (call, report) => {
    const options = hooks(call);
    const result = await generateText({
      model: call.model,
      system: call.system,
      prompt: call.prompt,
      maxOutputTokens: call.maxOutputTokens,
      output: Output.object({ schema: call.schema }),
      abortSignal: call.signal,
      maxRetries: 0,
      providerOptions: {
        ...buildEffortProviderOptions(call.model, call.effort),
        gateway: {
          ...options.providerOptions.gateway,
          ...KNOWLEDGE_GATEWAY_PROVIDER_OPTIONS.gateway,
        },
      },
      onStepEnd: async (step) => {
        report(callUsage(call.model, step.usage, step.providerMetadata));
        await options.onStepEnd(step);
      },
    });

    return result.output;
  };
}
