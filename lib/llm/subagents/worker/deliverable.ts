import type { LanguageModelUsage, ModelMessage } from "ai";

import {
  estimateSubagentStepsCostUsd,
  prepareSubagentStep,
  subagentRunLimits,
} from "./cost-limits";
import { replayableMessages, throughLastToolResult } from "./replay";

import { estimateTokenCountSync } from "@/lib/chat/tokenizer";
import { computeUsageCostUsd } from "@/lib/rate-limit/llm-cost";
import { readGatewayBilledCostUsd } from "@/lib/usage/gateway-attribution";

const NO_REPORT = "The worker returned no report. The assignment is incomplete.";
const WRAP_UP =
  "Return the requested report now in plain text. Cite the available evidence. Identify any missing information or failed operations. You cannot call tools or repeat an action.";
/** Thinking counts toward the cap, so a run that can afford more than this gets a full step. */
const MIN_REPORT_OUTPUT_TOKENS = 1_200;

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
 *
 * The request asks for the report in a closing user turn. Providers reject one that ends on the
 * assistant's silent turn, and the system prompt and tools stay as the run sent them.
 */
export function planReportRecovery(
  first: Attempt,
  input: {
    modelId: string;
    research: boolean;
    messages: ModelMessage[];
    instructions: string;
    toolSchemaText: string;
  }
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
  const evidence = replayableMessages(
    [...input.messages, ...throughLastToolResult(first.responseMessages)],
    input.modelId
  );
  // Compaction keeps the last user turn and tool pair, so the request to report is added after it
  // and only counted here.
  const prepared = prepareSubagentStep({
    instructions: input.instructions,
    stepNumber: first.steps.length,
    steps: first.steps,
    messages: evidence,
    toolSchemaText: `${input.toolSchemaText}\n${WRAP_UP}`,
    research: input.research,
    modelId: input.modelId,
  });
  const messages: ModelMessage[] = [
    ...(prepared.messages ?? evidence),
    { role: "user", content: WRAP_UP },
  ];

  const costSoFar = first.steps.reduce((total, step) => {
    const billed = readGatewayBilledCostUsd(step.providerMetadata);

    if (billed != null) return total + billed;
    if (step.usage.inputTokens == null || step.usage.outputTokens == null) return Infinity;

    return total + estimateSubagentStepsCostUsd([step], input.modelId);
  }, 0);
  const inputTokens = estimateTokenCountSync(
    `${input.instructions}\n${input.toolSchemaText}\n${JSON.stringify(messages)}`
  );
  const maxOutputTokens = [
    prepared.maxOutputTokens,
    Math.min(prepared.maxOutputTokens, MIN_REPORT_OUTPUT_TOKENS),
  ].find(
    (outputTokens) =>
      costSoFar + computeUsageCostUsd(input.modelId, { inputTokens, outputTokens }) <=
      limits.maxRunCostUsd
  );

  if (maxOutputTokens === undefined) {
    throw new Error("No report was returned within the assignment's spending limit.");
  }

  return { messages, maxOutputTokens };
}
