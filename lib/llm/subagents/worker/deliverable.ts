import type { LanguageModelUsage, ModelMessage } from "ai";

import {
  compactTextMiddle,
  estimateSubagentStepsCostUsd,
  MIN_REPORT_OUTPUT_TOKENS,
  prepareSubagentStep,
  subagentRunLimits,
} from "./cost-limits";
import { replayableMessages, throughLastToolResult } from "./replay";

import { estimateTokenCountSync } from "@/lib/chat/tokenizer";
import { SubagentStopError } from "@/lib/llm/subagents/threads/finish-reason";
import { computeUsageCostUsd } from "@/lib/rate-limit/llm-cost";
import { readGatewayBilledCostUsd } from "@/lib/usage/gateway-attribution";

const NO_REPORT = "The worker returned no report. The assignment is incomplete.";
const WRAP_UP =
  "Return the requested report now in plain text. Cite the available evidence. Identify any missing information or failed operations. You cannot call tools or repeat an action.";
const CUT_OFF =
  "Your last reply was cut off at its output limit. Write the whole report again, much shorter, so that it ends.";
const OUT_OF_TIME =
  "The time for this assignment is up. Keep the report short and say what is unfinished.";
/** The cut-off draft is quoted back so its findings survive; this much shows where it was going. */
const QUOTED_DRAFT_CHARS = 24_000;
/** Small enough to finish in the time held back for it. */
const OUT_OF_TIME_REPORT_TOKENS = 4_000;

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

export function requireReport(text: string, draft?: string): string {
  if (!hasReport(text)) throw new SubagentStopError(NO_REPORT, "no_report", { draft });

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
  steps: ReadonlyArray<Step>;
  responseMessages: ModelMessage[];
  content: ReadonlyArray<{ type: string; toolCallId?: string }>;
};
type RunInput = {
  modelId: string;
  research: boolean;
  messages: ModelMessage[];
  instructions: string;
  toolSchemaText: string;
};

/**
 * The SDK returns text from the last step only. Never promote earlier narration or a raw
 * tool result into a report. One text-only synthesis may use the original run's remaining
 * allowance and existing evidence. An unfinished action or approval must stay blocked.
 *
 * A reply cut off at its output limit gets the same one request, for a shorter report. Its draft
 * travels with any failure, so finished writing is never thrown away or passed off as a report.
 */
export function planReportRecovery(first: Attempt, input: RunInput) {
  const cutOff = first.finishReason === "length";
  const draft = hasReport(first.text) ? first.text.trim() : undefined;

  if (first.content.some(({ type }) => type === "tool-approval-request")) {
    throw new SubagentStopError(
      "A tool needs approval. The assignment is incomplete.",
      "needs_approval",
      { draft }
    );
  }
  if (first.finishReason === "content-filter" || first.finishReason === "error") {
    throw new SubagentStopError(
      "The provider stopped this assignment before a report was ready.",
      "provider_stopped",
      { draft }
    );
  }
  if (draft && !cutOff && first.finishReason !== "tool-calls") return null;

  const completed = new Set(
    first.steps.flatMap((step) => step.toolResults.map((item) => item.toolCallId))
  );
  const pending = first.content.some(
    (part) => part.type === "tool-call" && (!part.toolCallId || !completed.has(part.toolCallId))
  );

  if (pending || first.content.some(({ type }) => type === "tool-error")) {
    throw new SubagentStopError(
      "A tool did not return a usable result. The assignment is incomplete.",
      "tool_failed",
      { draft }
    );
  }
  if (!cutOff && (!completed.size || !["stop", "tool-calls"].includes(first.finishReason))) {
    throw new SubagentStopError(NO_REPORT, "no_report", { draft });
  }
  if (first.steps.length >= subagentRunLimits(input.research, input.modelId).maxSteps) {
    throw new SubagentStopError(
      "The worker reached its step limit without a report. Narrow the assignment.",
      "step_limit",
      { draft }
    );
  }

  return requestReport({
    input,
    steps: first.steps,
    evidence: [...input.messages, ...throughLastToolResult(first.responseMessages)],
    closing: cutOff
      ? [
          WRAP_UP,
          CUT_OFF,
          ...(draft
            ? [`Your unfinished draft:\n\n${compactTextMiddle(draft, QUOTED_DRAFT_CHARS)}`]
            : []),
        ].join("\n\n")
      : WRAP_UP,
    draft,
  });
}

/**
 * A run that ran out of time while working: one short report from the evidence it had when its
 * last step began. Without a finished tool call there is nothing to report from.
 */
export function planOutOfTimeReport(
  progress: { steps: ReadonlyArray<Step>; messages: ModelMessage[] } | undefined,
  input: RunInput
) {
  if (!progress?.steps.some((step) => step.toolResults.length > 0)) {
    throw new SubagentStopError(
      "The worker ran out of time before it had anything to report.",
      "time_limit"
    );
  }
  const plan = requestReport({
    input,
    steps: progress.steps,
    evidence: progress.messages,
    closing: `${WRAP_UP}\n\n${OUT_OF_TIME}`,
  });

  return { ...plan, maxOutputTokens: Math.min(plan.maxOutputTokens, OUT_OF_TIME_REPORT_TOKENS) };
}

/**
 * The request asks for the report in a closing user turn. Providers reject one that ends on the
 * assistant's silent turn, and the system prompt and tools stay as the run sent them.
 */
function requestReport(args: {
  input: RunInput;
  steps: ReadonlyArray<Step>;
  evidence: ModelMessage[];
  closing: string;
  draft?: string;
}) {
  const { input, steps, closing, draft } = args;
  const evidence = replayableMessages(args.evidence, input.modelId);
  // Compaction keeps the last user turn and tool pair, so the request to report is added after it
  // and only counted here.
  const prepared = keepDraft(draft, () =>
    prepareSubagentStep({
      instructions: input.instructions,
      stepNumber: steps.length,
      steps,
      messages: evidence,
      toolSchemaText: `${input.toolSchemaText}\n${closing}`,
      research: input.research,
      modelId: input.modelId,
    })
  );
  const messages: ModelMessage[] = [
    ...(prepared.messages ?? evidence),
    { role: "user", content: closing },
  ];

  const costSoFar = steps.reduce((total, step) => {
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
      subagentRunLimits(input.research, input.modelId).maxRunCostUsd
  );

  if (maxOutputTokens === undefined) {
    throw new SubagentStopError(
      "No report was returned within the assignment's spending limit.",
      "cost_limit",
      { draft }
    );
  }

  return { messages, maxOutputTokens };
}

function keepDraft<T>(draft: string | undefined, task: () => T): T {
  try {
    return task();
  } catch (error) {
    if (!draft || !(error instanceof SubagentStopError)) throw error;
    throw new SubagentStopError(error.message, error.finishReason, { draft, cause: error });
  }
}
