import type { ModelMessage, StepResult, ToolSet } from "ai";
import type { ContextBudgetEstimate } from "@/lib/chat/context-budget";
import type { PromptFingerprint, TurnTraceStep } from "@/lib/thread-metrics/trace";

import { createHash } from "node:crypto";

import { asSchema } from "ai";

import { approximateTokenCount } from "@/lib/chat/approximate-token-count";
import { CURRENT_DATE_MARKER } from "@/lib/system-prompt/current-date";
import {
  FINGERPRINT_LENGTH,
  HISTORY_FINGERPRINT_CAP,
  SYSTEM_BLOCK_CHARS,
} from "@/lib/thread-metrics/trace";
import { readGatewayBilledCostUsd, readGatewayProvider } from "@/lib/usage/gateway-attribution";

type RecordedStep = Pick<
  StepResult<ToolSet>,
  "usage" | "providerMetadata" | "finishReason" | "toolCalls"
> & { performance?: Partial<StepResult<ToolSet>["performance"]> };

function ms(value: number | undefined): number | undefined {
  return value != null && Number.isFinite(value) ? Math.max(0, Math.round(value)) : undefined;
}

export function traceStep(step: RecordedStep): TurnTraceStep {
  return {
    inputTokens: step.usage.inputTokens,
    cacheReadTokens: step.usage.inputTokenDetails?.cacheReadTokens,
    cacheWriteTokens: step.usage.inputTokenDetails?.cacheWriteTokens,
    outputTokens: step.usage.outputTokens,
    reasoningTokens: step.usage.outputTokenDetails?.reasoningTokens,
    costUsd: readGatewayBilledCostUsd(step.providerMetadata),
    provider: readGatewayProvider(step.providerMetadata),
    finishReason: step.finishReason,
    stepMs: ms(step.performance?.stepTimeMs),
    responseMs: ms(step.performance?.responseTimeMs),
    firstOutputMs: ms(step.performance?.timeToFirstOutputMs),
    tools: step.toolCalls.map((call) => ({
      id: call.toolCallId,
      name: call.toolName,
      ms: ms(step.performance?.toolExecutionMs?.[call.toolCallId]),
    })),
  };
}

/**
 * One-way fingerprints of the prompt's cacheable parts. Salted with the thread id, so equal text
 * in two threads does not match. Built when the reply is saved, so it never delays a send.
 */
export async function fingerprintPrompt(args: {
  chatId: string;
  system: string;
  tools: ToolSet;
  messages: readonly ModelMessage[];
}): Promise<PromptFingerprint> {
  const hash = (text: string) =>
    createHash("sha256")
      .update(`${args.chatId}\n${text}`)
      .digest("base64url")
      .slice(0, FINGERPRINT_LENGTH);
  let blocks = "";
  const marker = args.system.lastIndexOf(CURRENT_DATE_MARKER);
  const body = marker === -1 ? args.system : args.system.slice(0, marker);
  const [hour, ...tail] =
    marker === -1 ? [] : args.system.slice(marker + CURRENT_DATE_MARKER.length).split("\n");

  for (let i = 0; i < body.length; i += SYSTEM_BLOCK_CHARS) {
    blocks += hash(body.slice(i, i + SYSTEM_BLOCK_CHARS));
  }
  let toolTokens = 0;

  const tools = await Promise.all(
    Object.entries(args.tools).map(async ([name, definition]) => {
      const { description, inputSchema } = definition as {
        description?: unknown;
        inputSchema?: Parameters<typeof asSchema>[0];
      };
      const schema = inputSchema ? await asSchema(inputSchema).jsonSchema : null;

      const sent = JSON.stringify([
        name,
        typeof description === "string" ? description : null,
        schema,
      ]);

      toolTokens += approximateTokenCount(sent);

      return hash(sent);
    })
  );
  const history = args.messages.slice(0, HISTORY_FINGERPRINT_CAP);

  return {
    system: {
      chars: body.length,
      blocks,
      hour,
      tail: tail.length > 0 ? hash(tail.join("\n").replace(/ time=\S+/, "")) : undefined,
    },
    tools: { names: Object.keys(args.tools), hashes: tools.join(""), tokens: toolTokens },
    history: {
      count: args.messages.length,
      hashes: history.map((message) => hash(JSON.stringify(message))).join(""),
    },
  };
}

/** The context record to save with a reply. Diagnostics must never cost the reply itself. */
export async function withTurnTrace(
  budget: ContextBudgetEstimate | undefined,
  turn: {
    startedAt: string;
    effort?: string;
    steps: TurnTraceStep[];
  } & Parameters<typeof fingerprintPrompt>[0]
): Promise<ContextBudgetEstimate | undefined> {
  if (!budget?.lastTurn) return budget;
  const { startedAt, effort, steps } = turn;
  const prompt = await fingerprintPrompt(turn).catch(() => undefined);

  return {
    ...budget,
    lastTurn: { ...budget.lastTurn, trace: { v: 1, startedAt, effort, steps, prompt } },
  };
}
