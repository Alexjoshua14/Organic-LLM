/**
 * What the "Tool outputs" context segment is made of, per tool. The segment counts every
 * non-text part of the packed messages, serialized as JSON (`getMessageToolPartsForTokenEstimate`
 * in lib/chat/context-budget.ts); this applies the same serialization part by part, so the rows
 * add up to that segment. That includes reasoning and file parts, which get rows of their own.
 *
 * Client-safe and synchronous. Uses the ~4-characters-a-token approximation unless given a
 * tokenizer, so figures are estimates.
 */

import type { UIMessage } from "ai";

import { approximateTokenCount } from "@/lib/chat/approximate-token-count";

export type ToolOutputRow = {
  key: string;
  /** Tool name for tool calls; "Reasoning", "Files" or the part type otherwise. */
  name: string;
  kind: "tool" | "reasoning" | "file" | "other";
  calls: number;
  /** Everything the part carries into context: input, output and envelope. */
  tokens: number;
  /** The output alone, for tool calls. */
  outputTokens: number;
  largestCallTokens: number;
};

export type ToolOutputBreakdown = {
  rows: ToolOutputRow[];
  totalTokens: number;
  /** Messages whose parts were counted (the window as this client holds it). */
  messagesCounted: number;
};

function counted(part: UIMessage["parts"][number]): boolean {
  return part.type !== "text" && part.type !== "step-start" && !part.type.startsWith("data-");
}

function identify(part: UIMessage["parts"][number]): Pick<ToolOutputRow, "key" | "name" | "kind"> {
  const typed = part as { type: string; toolName?: string; toolInvocation?: { toolName?: string } };

  if (typed.type === "dynamic-tool" && typed.toolName) {
    return { key: `tool:${typed.toolName}`, name: typed.toolName, kind: "tool" };
  }
  if (typed.type.startsWith("tool-") && typed.type !== "tool-invocation") {
    const name = typed.type.slice("tool-".length);

    return { key: `tool:${name}`, name, kind: "tool" };
  }
  if (typed.type === "tool-invocation") {
    const name = typed.toolInvocation?.toolName ?? typed.toolName ?? "tool";

    return { key: `tool:${name}`, name, kind: "tool" };
  }
  if (typed.type === "reasoning") return { key: "reasoning", name: "Reasoning", kind: "reasoning" };
  if (typed.type === "file") return { key: "file", name: "Files", kind: "file" };

  return { key: `part:${typed.type}`, name: typed.type, kind: "other" };
}

function outputOf(part: UIMessage["parts"][number]): unknown {
  const typed = part as {
    output?: unknown;
    toolInvocation?: { result?: unknown };
    result?: unknown;
  };

  return typed.output ?? typed.toolInvocation?.result ?? typed.result;
}

export function toolOutputBreakdown(
  messages: readonly UIMessage[],
  countTokens: (text: string) => number = approximateTokenCount
): ToolOutputBreakdown {
  const rows = new Map<string, ToolOutputRow>();
  let totalTokens = 0;

  for (const message of messages) {
    for (const part of message.parts ?? []) {
      if (!counted(part)) continue;
      const id = identify(part);
      const tokens = countTokens(JSON.stringify(part));
      const output = id.kind === "tool" ? outputOf(part) : undefined;
      const outputTokens = output === undefined ? 0 : countTokens(JSON.stringify(output));
      const row = rows.get(id.key) ?? {
        ...id,
        calls: 0,
        tokens: 0,
        outputTokens: 0,
        largestCallTokens: 0,
      };

      row.calls += 1;
      row.tokens += tokens;
      row.outputTokens += outputTokens;
      row.largestCallTokens = Math.max(row.largestCallTokens, tokens);
      rows.set(id.key, row);
      totalTokens += tokens;
    }
  }

  return {
    rows: [...rows.values()].sort((a, b) => b.tokens - a.tokens),
    totalTokens,
    messagesCounted: messages.length,
  };
}
