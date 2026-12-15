import type { LanguageModelUsage, ModelMessage } from "ai";

import {
  estimateSubagentStepsCostUsd,
  prepareSubagentStep,
  subagentRunLimits,
} from "./cost-limits";

import { estimateTokenCountSync } from "@/lib/chat/tokenizer";
import { computeUsageCostUsd } from "@/lib/rate-limit/llm-cost";
import { readGatewayBilledCostUsd } from "@/lib/usage/gateway-attribution";

const NO_REPORT = "The worker returned no report. The assignment is incomplete.";
const WRAP_UP =
  "Return the requested report now in plain text. Cite the available evidence. Identify any missing information or failed operations. You cannot call tools or repeat an action.";

/** A model can also echo a previous turn's synthetic success message. */
export function hasReport(text: string): boolean {
  const visible = text.replace(/[\s\p{Cf}]+/gu, " ").trim();

  return (
    Boolean(visible) &&
    !/^(i finished without anything to report|worker finished with an empty response)\.?$/i.test(
      visible
    )
  );
}

export function requireReport(text: string): string {
  if (!hasReport(text)) throw new Error(NO_REPORT);

  return text.trim();
}

type Step = {
  usage: LanguageModelUsage;
  providerMetadata?: unknown;
  toolResults: ReadonlyArray<{ toolCallId: string }>;
};
type Attempt = {
  text: string;
  finishReason: string;
  steps: Step[];
  responseMessages: ModelMessage[];
  content: ReadonlyArray<{ type: string; toolCallId?: string }>;
};

/**
 * The SDK returns text from the last step only. Never promote earlier narration or a raw
 * tool result into a report. One text-only synthesis may use the original run's remaining
 * allowance and existing evidence. An unfinished action or approval must stay blocked.
 */
export function planReportRecovery(
  first: Attempt,
  input: { modelId: string; research: boolean; messages: ModelMessage[]; instructions: string }
) {
  if (first.content.some(({ type }) => type === "tool-approval-request")) {
    throw new Error("A tool needs approval. The assignment is incomplete.");
  }
  if (first.finishReason === "content-filter" || first.finishReason === "error") {
    throw new Error("The provider stopped this assignment before a report was ready.");
  }
  if (first.finishReason === "length") {
    throw new Error("The worker reached the output limit before finishing its report.");
  }
  if (hasReport(first.text) && first.finishReason !== "tool-calls") return null;

  const limits = subagentRunLimits(input.research);
  const completed = new Set(
    first.steps.flatMap((step) => step.toolResults.map((item) => item.toolCallId))
  );
  const pending = first.content.some(
    (part) => part.type === "tool-call" && (!part.toolCallId || !completed.has(part.toolCallId))
  );

  if (pending || first.content.some(({ type }) => type === "tool-error")) {
    throw new Error("A tool did not return a usable result. The assignment is incomplete.");
  }
  if (!completed.size || !["stop", "tool-calls"].includes(first.finishReason)) {
    throw new Error(NO_REPORT);
  }
  if (first.steps.length >= limits.maxSteps) {
    throw new Error("The worker reached its step limit without a report. Narrow the assignment.");
  }
  const messages = [...input.messages, ...first.responseMessages];
  const instructions = input.instructions + "\n\n" + WRAP_UP;
  const prepared = prepareSubagentStep({
    instructions,
    stepNumber: first.steps.length,
    steps: first.steps,
    messages,
    toolSchemaText: "",
    research: input.research,
    modelId: input.modelId,
  });

  const costSoFar = first.steps.reduce((total, step) => {
    const billed = readGatewayBilledCostUsd(step.providerMetadata);

    if (billed != null) return total + billed;
    if (step.usage.inputTokens == null || step.usage.outputTokens == null) return Infinity;

    return total + estimateSubagentStepsCostUsd([step], input.modelId);
  }, 0);
  const finalMessages = prepared.messages ?? messages;
  const finalInstructions = prepared.instructions ?? instructions;
  const maxOutputTokens = Math.min(prepared.maxOutputTokens, 1200);
  const estimate = computeUsageCostUsd(input.modelId, {
    inputTokens: estimateTokenCountSync(finalInstructions + "\n" + JSON.stringify(finalMessages)),
    outputTokens: maxOutputTokens,
  });

  if (costSoFar + estimate > limits.maxRunCostUsd) {
    throw new Error("No report was returned within the assignment's spending limit.");
  }

  return { instructions: finalInstructions, messages: finalMessages, maxOutputTokens };
}
