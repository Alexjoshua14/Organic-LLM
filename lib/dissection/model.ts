/**
 * Message dissection: what went into one assistant reply, read from what the server already
 * saved on it (the `data-context-budget` part: segments, usage, memories, tools, and the ids of
 * the packed window) plus the reply's own tool parts. Client-safe and synchronous, so the card
 * can render in the same frame the user clicks.
 */

import type { UIMessage } from "ai";
import type {
  ContextBudgetEstimate,
  ContextBudgetSegment,
  ContextBudgetUsage,
} from "@/lib/chat/context-budget";
import type { RuntimeSnapshot } from "@/lib/runtime/snapshot";

import { replyPlainText } from "./title";
import { toolOutputBreakdown, type ToolOutputBreakdown } from "./tool-breakdown";

import { chatModelById } from "@/lib/schemas/chat";
import {
  parseAssembledCall,
  type AssembledCallView,
} from "@/lib/llm/subagents/orchestrator/assembled-call";

export type DissectionCostLine = { tokens: number | null };

export type DissectionContextMessage = {
  id: string;
  role: "user" | "assistant" | "system";
  excerpt: string;
  /** The user message this reply answered. */
  isPrompt: boolean;
};

export type DissectionToolCall = {
  id: string;
  name: string;
  state: string;
  /** `delegate_to_model` calls: which model did the work and what it used. */
  delegate?: {
    modelId: string;
    modelName: string;
    lane?: string;
    inputTokens?: number;
    outputTokens?: number;
  };
};

export type MessageDissection = {
  messageId: string;
  /** False for replies saved before the context record existed. */
  recorded: boolean;
  /** The saved context record itself, for the shared context-usage visuals. */
  budget: ContextBudgetEstimate | null;
  model: { id: string | null; name: string | null; viaAuto: boolean };
  usage: ContextBudgetUsage | null;
  cost: {
    uncachedInput: DissectionCostLine;
    /** Provider cache reads (subset of input). */
    cachedInput: DissectionCostLine;
    /** Provider cache writes when reported. */
    cacheWrite: DissectionCostLine;
    output: DissectionCostLine;
    /**
     * Complete Gateway-billed USD for the reply's model calls, or null when the Gateway did
     * not report a cost. Never a list-price estimate.
     */
    totalUsd: number | null;
    totalSource: "gateway" | null;
  };
  cacheHitRatio: number | null;
  segments: ContextBudgetSegment[];
  windowTokens: number | null;
  contextWindowTokens: number | null;
  context: {
    messages: DissectionContextMessage[];
    /** Ids were recorded; otherwise `messages` is reconstructed from position. */
    exact: boolean;
    packedMessageCount: number | null;
    totalThreadMessages: number | null;
    includesRollingSummary: boolean;
    /** Ids recorded that this client no longer holds (e.g. trimmed history). */
    unavailable: number;
  };
  memories: { injected: number; referenced: number };
  /** The "Tool outputs" segment, per tool, from the window's messages this client holds. */
  toolOutputs: ToolOutputBreakdown;
  tools: { armed: string[]; called: DissectionToolCall[] };
  /** Server runtime snapshot when the send recorded one (admin diagnostics). */
  runtime: RuntimeSnapshot | null;
  /**
   * Assembled subagent calls from this reply. Admin Dissection only: counts, model, refs —
   * never assignment bodies or memory text.
   */
  dispatchCalls: DissectionDispatchCall[];
};

export type DissectionDispatchCall = {
  id: string;
  specialist: string | null;
  dryRun: boolean;
  refused: boolean;
  call: AssembledCallView;
};

const EXCERPT_MAX = 140;

function excerptOf(message: UIMessage): string {
  const text = replyPlainText(message).replace(/\s+/g, " ").trim();

  if (text) return text.length > EXCERPT_MAX ? `${text.slice(0, EXCERPT_MAX - 1)}…` : text;
  const files = message.parts.filter((part) => part.type === "file").length;

  return files > 0 ? `${files} attachment${files === 1 ? "" : "s"}` : "(no text)";
}

export function contextBudgetOf(message: UIMessage): ContextBudgetEstimate | null {
  for (let i = message.parts.length - 1; i >= 0; i -= 1) {
    const part = message.parts[i]!;

    if (part.type === "data-context-budget") {
      const data = (part as { data?: unknown }).data;

      if (data && typeof data === "object" && "segments" in data) {
        return data as ContextBudgetEstimate;
      }
    }
  }

  return null;
}

/**
 * Provider-reported token totals for one reply. Monetary total is Gateway-billed only —
 * list-price splits stay out of dissection so they cannot be read as official cost.
 */
export function costBreakdown(usage: ContextBudgetUsage | null): MessageDissection["cost"] {
  const empty = { tokens: null };

  if (!usage) {
    return {
      uncachedInput: empty,
      cachedInput: empty,
      cacheWrite: empty,
      output: empty,
      totalUsd: null,
      totalSource: null,
    };
  }
  const cached = usage.cachedInputTokens ?? null;
  // A cache write is its own input category. Do not count it again as fresh input.
  // Older snapshots may lack the provider's no-cache count and/or the full split.
  const writes = usage.cacheWriteTokens;
  const uncached =
    usage.uncachedInputTokens ??
    (usage.inputTokens != null &&
    cached != null &&
    writes != null &&
    cached + writes <= usage.inputTokens
      ? usage.inputTokens - cached - writes
      : null);
  const gateway =
    usage.complete &&
    usage.modelCalls > 0 &&
    usage.costSource === "gateway" &&
    usage.costUsd != null &&
    Number.isFinite(usage.costUsd) &&
    usage.costUsd >= 0;

  return {
    uncachedInput: { tokens: uncached },
    cachedInput: { tokens: cached },
    cacheWrite: { tokens: usage.cacheWriteTokens ?? null },
    output: { tokens: usage.outputTokens ?? null },
    totalUsd: gateway ? (usage.costUsd ?? null) : null,
    totalSource: gateway ? "gateway" : null,
  };
}

export function toolCallsOf(message: UIMessage): DissectionToolCall[] {
  const calls: DissectionToolCall[] = [];

  for (const part of message.parts) {
    const isStatic = part.type.startsWith("tool-");
    const isDynamic = part.type === "dynamic-tool";

    if (!isStatic && !isDynamic) continue;
    const tool = part as {
      type: string;
      toolName?: string;
      toolCallId?: string;
      state?: string;
      output?: unknown;
    };
    const name = isDynamic ? (tool.toolName ?? "tool") : tool.type.slice("tool-".length);
    const call: DissectionToolCall = {
      id: tool.toolCallId ?? `${name}-${calls.length}`,
      name,
      state: tool.state ?? "unknown",
    };

    if (name === "delegate_to_model" && tool.output && typeof tool.output === "object") {
      const out = tool.output as {
        model?: unknown;
        lane?: unknown;
        usage?: { inputTokens?: unknown; outputTokens?: unknown };
      };

      if (typeof out.model === "string") {
        call.delegate = {
          modelId: out.model,
          modelName: chatModelById(out.model)?.name ?? out.model,
          lane: typeof out.lane === "string" ? out.lane : undefined,
          inputTokens:
            typeof out.usage?.inputTokens === "number" ? out.usage.inputTokens : undefined,
          outputTokens:
            typeof out.usage?.outputTokens === "number" ? out.usage.outputTokens : undefined,
        };
      }
    }
    calls.push(call);
  }

  return calls;
}

const DISPATCH_CALL_CAP = 8;

function dispatchCallsOf(message: UIMessage): DissectionDispatchCall[] {
  const rows: DissectionDispatchCall[] = [];

  for (const part of message.parts) {
    const isStatic = part.type === "tool-dispatch_subagent";
    const isDynamic =
      part.type === "dynamic-tool" &&
      "toolName" in part &&
      (part as { toolName?: string }).toolName === "dispatch_subagent";

    if (!isStatic && !isDynamic) continue;
    const tool = part as { toolCallId?: string; output?: unknown };
    const output = tool.output;
    const call = parseAssembledCall(output);

    if (!call) continue;
    const record =
      output != null && typeof output === "object" && !Array.isArray(output)
        ? (output as Record<string, unknown>)
        : null;
    const specialist =
      typeof record?.name === "string"
        ? record.name
        : typeof record?.agentId === "string"
          ? record.agentId
          : null;

    rows.push({
      id: tool.toolCallId ?? `dispatch-${rows.length}`,
      specialist,
      dryRun: record?.dryRun === true,
      refused: record?.success === false || record?.ok === false,
      call,
    });
    if (rows.length >= DISPATCH_CALL_CAP) break;
  }

  return rows;
}

export function buildMessageDissection(params: {
  message: UIMessage;
  /** The thread as this client holds it, oldest first. */
  threadMessages: readonly UIMessage[];
}): MessageDissection {
  const { message, threadMessages } = params;
  const budget = contextBudgetOf(message);
  const lastTurn = budget?.lastTurn;
  const usage = lastTurn?.usage ?? null;
  const savedModel = (message as UIMessage & { model?: unknown }).model;
  const modelId =
    budget?.resolvedModelId ??
    budget?.modelId ??
    (typeof savedModel === "string" ? savedModel : null);
  const index = threadMessages.findIndex((m) => m.id === message.id);
  const before = index >= 0 ? threadMessages.slice(0, index) : [];
  const promptId = [...before].reverse().find((m) => m.role === "user")?.id;
  const byId = new Map(threadMessages.map((m) => [m.id, m]));

  let contextMessages: DissectionContextMessage[];
  /** The window's messages before the prompt: what the "Tool outputs" segment counted. */
  let historyMessages: UIMessage[];
  let unavailable = 0;
  const ids = lastTurn?.contextMessageIds;

  const toContext = (m: UIMessage): DissectionContextMessage => ({
    id: m.id,
    role: m.role,
    excerpt: excerptOf(m),
    isPrompt: m.id === promptId,
  });

  if (ids && ids.length > 0) {
    contextMessages = [];
    historyMessages = [];
    for (const id of ids) {
      const found = byId.get(id);

      if (!found) {
        unavailable += 1;
        continue;
      }
      contextMessages.push(toContext(found));
      if (found.id !== promptId) historyMessages.push(found);
    }
  } else {
    const packed = budget?.packedMessageCount ?? before.length;
    const window = before.slice(-Math.max(0, packed));

    contextMessages = window.map(toContext);
    historyMessages = window.filter((m) => m.id !== promptId);
  }

  const inputTokens = usage?.inputTokens;
  const cachedTokens = usage?.cachedInputTokens;

  return {
    messageId: message.id,
    recorded: Boolean(budget),
    budget,
    model: {
      id: modelId,
      name: modelId ? (chatModelById(modelId)?.name ?? modelId) : null,
      viaAuto: Boolean(budget?.resolvedModelId && budget.resolvedModelId !== budget.modelId),
    },
    usage,
    cost: costBreakdown(usage),
    cacheHitRatio:
      inputTokens != null && inputTokens > 0 && cachedTokens != null
        ? Math.min(1, cachedTokens / inputTokens)
        : null,
    segments: (budget?.segments ?? []).filter((s) => s.id !== "free" && s.tokens > 0),
    windowTokens: budget ? budget.nextSubmitTokens : null,
    contextWindowTokens: budget?.contextWindowTokens ?? null,
    context: {
      messages: contextMessages,
      exact: Boolean(ids && ids.length > 0),
      packedMessageCount: budget?.packedMessageCount ?? null,
      totalThreadMessages: budget?.totalThreadMessages ?? null,
      includesRollingSummary: budget?.includesRollingSummary ?? false,
      unavailable,
    },
    memories: {
      injected: lastTurn?.memoriesInjected ?? budget?.memoriesInjected ?? 0,
      referenced: budget?.memoryContext?.length ?? 0,
    },
    tools: { armed: budget?.activeToolNames ?? [], called: toolCallsOf(message) },
    toolOutputs: toolOutputBreakdown(historyMessages),
    dispatchCalls: dispatchCallsOf(message),
    runtime: budget?.runtime ?? null,
  };
}
