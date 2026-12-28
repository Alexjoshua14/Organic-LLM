/**
 * The admin export of one thread: what every message cost, what went into it, and why the prompt
 * cache was or wasn't reused. Holds counts, ids, names and times; never message, memory, summary or
 * tool text. Anything a reply didn't record is null, not zero.
 */

import type { UIMessage } from "ai";
import type { ContextBudgetSegmentId } from "@/lib/chat/context-budget";
import type { CacheReason, CacheStatus, CacheTurn } from "@/lib/thread-metrics/cache-reason";
import type { TurnTrace } from "@/lib/thread-metrics/trace";

import { approximateTokenCount } from "@/lib/chat/approximate-token-count";
import { contextBudgetOf, toolCallsOf } from "@/lib/dissection/model";
import {
  ASSUMED_CACHE_LIFETIME_MS,
  explainCache,
  laterCallMiss,
} from "@/lib/thread-metrics/cache-reason";

export type ThreadMetricsRow = {
  id: string;
  role: string;
  createdAt: string | null;
  /** Null when the row could not be read. */
  message: UIMessage | null;
};

type ToolCallMetrics = {
  name: string;
  state: string;
  /** Estimates, at about four characters a token. */
  inputTokens: number;
  outputTokens: number | null;
  ms: number | null;
  /** Which model call of the reply asked for it, from 1. */
  modelCall: number | null;
  /** Another model did the work; its tokens are not part of this reply's totals. */
  delegate?: { model: string; inputTokens: number | null; outputTokens: number | null };
};

type UserMetrics = {
  n: number;
  id: string;
  role: "user";
  sentAt: string | null;
  sinceLastReplyMs: number | null;
  /** The typed text, estimated. Null when the message holds only files, whose size isn't known. */
  inputTokens: number | null;
  attachments: number;
};

type ReplyMetrics = {
  n: number;
  id: string;
  role: "assistant";
  startedAt: string | null;
  savedAt: string | null;
  model: string | null;
  chosenByAuto: boolean;
  provider: string | null;
  effort: string | null;
  finishReason: string | null;
  /** False when the reply was stopped or failed: its last model call is missing from every total. */
  complete: boolean | null;
  /** Reported by the provider, across every finished model call in the reply. */
  tokens: {
    input: number | null;
    inputCached: number | null;
    /** Stored in the cache by this reply; some providers charge extra for it. */
    inputCacheWrite: number | null;
    /** Neither read from the cache nor written to it. */
    inputUncached: number | null;
    output: number | null;
    reasoning: number | null;
  };
  costUsd: number | null;
  /** `gateway` was billed. `estimate` is list price, without cache-write charges. */
  costSource: "gateway" | "estimate" | null;
  /** What we assembled for the first model call, estimated. */
  context: {
    userMessage: number;
    systemPrompt: number;
    /** Our written guidance on using the tools. */
    toolInstructions: number;
    /** Tool names, descriptions and schemas. Null for replies saved before these were measured. */
    toolDefinitions: number | null;
    memories: number;
    memoriesInjected: number;
    summary: number;
    earlierMessages: number;
    earlierToolOutputs: number;
    total: number;
    toolsOffered: number;
    messagesSent: number | null;
    /** First call as billed, minus `total` and the tool definitions. */
    unaccounted: number | null;
  } | null;
  cache: {
    hitPercent: number | null;
    status: CacheStatus;
    why: string | null;
    reason: CacheReason["code"] | null;
    basis: CacheReason["basis"] | null;
    /** Other changes that would also have broken the cache. */
    alsoChanged: string[];
    sinceLastReplyMs: number | null;
  };
  timing: {
    /** From the question being saved to the first model call: memory, search and assembly. */
    beforeModelMs: number | null;
    totalMs: number | null;
    /** `measured`, or `saved_times`: up to the reply's saved time, from its start or the question. */
    source: "measured" | "saved_times" | null;
    firstOutputMs: number | null;
    toolsMs: number | null;
  };
  tools: ToolCallMetrics[];
  modelCalls: {
    count: number | null;
    /** Per call; null for replies saved before calls were recorded. */
    calls:
      | {
          input: number | null;
          cacheRead: number | null;
          cacheWrite: number | null;
          output: number | null;
          costUsd: number | null;
          ms: number | null;
          firstOutputMs: number | null;
          finishReason: string | null;
          tools: string[];
        }[]
      | null;
  };
};

type OtherMetrics = {
  n: number;
  id: string;
  role: string;
  sentAt: string | null;
  note: string;
};

export type MessageMetrics = UserMetrics | ReplyMetrics | OtherMetrics;

type ToolRollup = {
  name: string;
  calls: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  averageOutputTokens: number;
  largestOutputTokens: number;
  largestInMessage: number;
  totalMs: number | null;
};

export type ThreadMetrics = ReturnType<typeof buildThreadMetrics>;

const isReply = (message: MessageMetrics): message is ReplyMetrics =>
  message.role === "assistant" && "cache" in message;

function time(iso: string | null | undefined): number | null {
  const ms = iso ? Date.parse(iso) : NaN;

  return Number.isFinite(ms) ? ms : null;
}

function between(from: number | null, to: number | null): number | null {
  return from != null && to != null && to >= from ? to - from : null;
}

/** The sum, or null when no value was recorded. */
function sum(values: readonly (number | null | undefined)[]): number | null {
  const known = values.filter((value): value is number => value != null);

  return known.length > 0 ? known.reduce((total, value) => total + value, 0) : null;
}

/** The sum, or null when any value is missing, for figures a partial sum would understate. */
function sumAll(values: readonly (number | null | undefined)[]): number | null {
  return values.every((value) => value != null) ? sum(values) : null;
}

function percent(part: number | null, whole: number | null): number | null {
  return part != null && whole ? Math.round(Math.min(1, part / whole) * 1000) / 10 : null;
}

function usd(value: number | null): number | null {
  return value == null ? null : Math.round(value * 1e6) / 1e6;
}

function tokens(value: number): string {
  return Math.round(value).toLocaleString("en-US");
}

function textTokens(message: UIMessage): number {
  return message.parts.reduce(
    (total, part) => total + (part.type === "text" ? approximateTokenCount(part.text) : 0),
    0
  );
}

function jsonTokens(value: unknown): number {
  return value === undefined ? 0 : approximateTokenCount(JSON.stringify(value) ?? "");
}

function toolMetrics(message: UIMessage, trace: TurnTrace | undefined): ToolCallMetrics[] {
  const parts = new Map(
    message.parts.flatMap((part) =>
      "toolCallId" in part && typeof part.toolCallId === "string"
        ? [[part.toolCallId, part as { input?: unknown; output?: unknown; errorText?: unknown }]]
        : []
    )
  );

  return toolCallsOf(message).map((call) => {
    const part = parts.get(call.id);
    const modelCall = trace?.steps.findIndex((step) => step.tools.some((t) => t.id === call.id));
    const recorded = trace?.steps.flatMap((step) => step.tools).find((t) => t.id === call.id);
    const output = part?.output ?? part?.errorText;

    return {
      name: call.name,
      state: call.state,
      inputTokens: jsonTokens(part?.input),
      outputTokens: output === undefined ? null : jsonTokens(output),
      ms: recorded?.ms ?? null,
      modelCall: modelCall != null && modelCall >= 0 ? modelCall + 1 : null,
      ...(call.delegate
        ? {
            delegate: {
              model: call.delegate.modelId,
              inputTokens: call.delegate.inputTokens ?? null,
              outputTokens: call.delegate.outputTokens ?? null,
            },
          }
        : {}),
    };
  });
}

function replyMetrics(
  n: number,
  row: ThreadMetricsRow & { message: UIMessage },
  question: { row: ThreadMetricsRow; tokens: number } | null,
  previous: CacheTurn | null,
  lastReply: { endedAtMs: number | null } | null
): { metrics: ReplyMetrics; turn: CacheTurn } {
  const budget = contextBudgetOf(row.message);
  const lastTurn = budget?.lastTurn;
  const usage = lastTurn?.usage;
  const trace = lastTurn?.trace;
  const steps = trace?.steps.length ? trace.steps : undefined;
  const savedModel = (row.message as UIMessage & { model?: unknown }).model;
  const model =
    budget?.resolvedModelId ??
    (typeof savedModel === "string" ? savedModel : null) ??
    budget?.modelId ??
    null;
  const segment = (id: ContextBudgetSegmentId) =>
    budget?.segments.find((s) => s.id === id)?.tokens ?? 0;
  const startedAt = trace?.startedAt ?? null;
  const savedAtMs = time(row.createdAt);
  const startedAtMs = time(startedAt) ?? time(question?.row.createdAt);
  // A failed last call leaves the saved totals empty; the finished calls are still known.
  const input = usage?.inputTokens ?? sum(steps?.map((s) => s.inputTokens) ?? []);
  const cached = usage?.cachedInputTokens ?? sum(steps?.map((s) => s.cacheReadTokens) ?? []);
  const written = usage?.cacheWriteTokens ?? sum(steps?.map((s) => s.cacheWriteTokens) ?? []);
  const output = usage?.outputTokens ?? sum(steps?.map((s) => s.outputTokens) ?? []);
  const billedSteps = sum(steps?.map((s) => s.costUsd) ?? []);
  const cost = usage?.costUsd ?? billedSteps;
  const complete = usage?.complete ?? null;
  const singleCall = !steps && usage?.modelCalls === 1;
  const firstCallInput = steps?.[0]?.inputTokens ?? (singleCall ? input : null) ?? undefined;
  const turn: CacheTurn = {
    modelId: model,
    provider: steps?.at(-1)?.provider,
    effort: trace?.effort,
    toolNames: budget?.activeToolNames,
    windowStartId: lastTurn?.contextMessageIds?.[0],
    systemTokens: budget ? segment("system") : undefined,
    memoryTokens: budget ? segment("memory") : undefined,
    startedAtMs,
    endedAtMs: savedAtMs,
    prompt: trace?.prompt,
    firstCallInput,
    lastCallInput: steps?.at(-1)?.inputTokens ?? (singleCall ? input : null) ?? undefined,
    cacheRead: (steps ? steps[0].cacheReadTokens : cached) ?? undefined,
    cacheInput: (steps ? steps[0].inputTokens : input) ?? undefined,
  };
  // The first call of this reply is compared with the provider the last reply ended on.
  const opening = explainCache(previous, { ...turn, provider: steps?.[0]?.provider }, lastReply);
  const later = steps ? laterCallMiss(steps) : null;
  const cache =
    later && opening.status === "hit"
      ? { status: "partial" as const, reason: later, alsoChanged: [] }
      : { ...opening, alsoChanged: later ? [...opening.alsoChanged, later] : opening.alsoChanged };
  const tools = toolMetrics(row.message, trace);
  // The interrupted call of an unfinished reply has no timing of its own.
  const measuredMs =
    complete === false ? null : sumAll(steps?.map((step) => step.stepMs) ?? [undefined]);
  const askedAtMs = time(question?.row.createdAt);
  const totalMs = measuredMs ?? between(startedAtMs, savedAtMs);
  const toolDefinitions = trace?.prompt?.tools.tokens ?? null;

  return {
    turn,
    metrics: {
      n,
      id: row.id,
      role: "assistant",
      startedAt,
      savedAt: row.createdAt,
      model,
      chosenByAuto: Boolean(budget?.resolvedModelId && budget.resolvedModelId !== budget.modelId),
      provider: turn.provider ?? null,
      effort: trace?.effort ?? null,
      finishReason: complete === false ? "interrupted" : (steps?.at(-1)?.finishReason ?? null),
      complete,
      tokens: {
        input,
        inputCached: cached,
        inputCacheWrite: written,
        inputUncached:
          usage?.uncachedInputTokens ??
          (input != null && cached != null ? Math.max(0, input - cached - (written ?? 0)) : null),
        output,
        reasoning: sum(steps?.map((step) => step.reasoningTokens) ?? []),
      },
      costUsd: usd(cost),
      costSource:
        usage?.costUsd != null ? (usage.costSource ?? null) : cost != null ? "gateway" : null,
      context: budget
        ? {
            userMessage: segment("draft") || (question?.tokens ?? 0),
            systemPrompt: segment("system"),
            toolInstructions: segment("tools"),
            toolDefinitions,
            memories: segment("memory"),
            memoriesInjected: lastTurn?.memoriesInjected ?? budget.memoriesInjected ?? 0,
            summary: segment("summary"),
            earlierMessages: segment("messages"),
            earlierToolOutputs: segment("tool_output"),
            total: budget.nextSubmitTokens,
            toolsOffered: budget.activeToolNames?.length ?? 0,
            messagesSent: lastTurn?.contextMessageIds?.length ?? budget.packedMessageCount ?? null,
            unaccounted:
              firstCallInput != null
                ? firstCallInput - budget.nextSubmitTokens - (toolDefinitions ?? 0)
                : null,
          }
        : null,
      cache: {
        hitPercent: percent(cached, input),
        status: cache.status,
        why: cache.reason?.text ?? null,
        reason: cache.reason?.code ?? null,
        basis: cache.reason?.basis ?? null,
        alsoChanged: cache.alsoChanged.map((reason) => reason.text),
        sinceLastReplyMs: between(lastReply?.endedAtMs ?? null, startedAtMs),
      },
      timing: {
        beforeModelMs: between(askedAtMs, time(startedAt)),
        totalMs,
        source: totalMs == null ? null : measuredMs != null ? "measured" : "saved_times",
        firstOutputMs: steps?.[0]?.firstOutputMs ?? null,
        toolsMs: sum(tools.map((tool) => tool.ms)),
      },
      tools,
      modelCalls: {
        count: steps?.length ?? usage?.modelCalls ?? null,
        calls:
          steps?.map((step) => ({
            input: step.inputTokens ?? null,
            cacheRead: step.cacheReadTokens ?? null,
            cacheWrite: step.cacheWriteTokens ?? null,
            output: step.outputTokens ?? null,
            costUsd: usd(step.costUsd ?? null),
            ms: step.stepMs ?? null,
            firstOutputMs: step.firstOutputMs ?? null,
            finishReason: step.finishReason ?? null,
            tools: step.tools.map((tool) => tool.name),
          })) ?? null,
      },
    },
  };
}

function rollupTools(replies: readonly ReplyMetrics[]): ToolRollup[] {
  const rows = new Map<string, ToolRollup>();

  for (const reply of replies) {
    for (const tool of reply.tools) {
      const row = rows.get(tool.name) ?? {
        name: tool.name,
        calls: 0,
        failed: 0,
        inputTokens: 0,
        outputTokens: 0,
        averageOutputTokens: 0,
        largestOutputTokens: 0,
        largestInMessage: reply.n,
        totalMs: null,
      };
      const output = tool.outputTokens ?? 0;

      row.calls += 1;
      if (tool.state === "output-error") row.failed += 1;
      row.inputTokens += tool.inputTokens;
      row.outputTokens += output;
      row.totalMs = sum([row.totalMs, tool.ms]);
      if (output > row.largestOutputTokens) {
        row.largestOutputTokens = output;
        row.largestInMessage = reply.n;
      }
      row.averageOutputTokens = Math.round(row.outputTokens / row.calls);
      rows.set(tool.name, row);
    }
  }

  return [...rows.values()].sort((a, b) => b.outputTokens - a.outputTokens);
}

const notFromCache = (reply: ReplyMetrics) =>
  reply.tokens.input != null && reply.tokens.inputCached != null
    ? Math.max(0, reply.tokens.input - reply.tokens.inputCached)
    : null;

/** Billed and estimated money never share a total. */
function costs(replies: readonly ReplyMetrics[]) {
  const from = (source: ReplyMetrics["costSource"]) =>
    usd(sum(replies.filter((r) => r.costSource === source).map((r) => r.costUsd)));

  return {
    billedCostUsd: from("gateway"),
    estimatedCostUsd: from("estimate"),
    repliesWithoutCost: replies.filter((r) => r.costUsd == null).length,
  };
}

function rollupBy<T extends string>(
  replies: readonly ReplyMetrics[],
  key: (reply: ReplyMetrics) => T | null
) {
  const groups = new Map<T, ReplyMetrics[]>();

  for (const reply of replies) {
    const name = key(reply);

    if (name) groups.set(name, [...(groups.get(name) ?? []), reply]);
  }

  return [...groups].map(([name, group]) => ({
    name,
    replies: group.length,
    inputTokens: sum(group.map((r) => r.tokens.input)),
    inputTokensNotFromCache: sum(group.map(notFromCache)),
    outputTokens: sum(group.map((r) => r.tokens.output)),
    ...costs(group),
    messages: group.map((r) => r.n),
  }));
}

/** The few lines worth reading before the rest. */
function highlights(replies: readonly ReplyMetrics[], tools: readonly ToolRollup[]): string[] {
  const lines: string[] = [];
  const cached = replies.filter((r) => r.tokens.inputCached != null && r.tokens.input != null);
  const input = sum(cached.map((r) => r.tokens.input));
  const hit = percent(sum(cached.map((r) => r.tokens.inputCached)), input);

  if (hit != null && input != null) {
    lines.push(`${hit}% of ${tokens(input)} input tokens came from cache.`);
  }
  const causes = rollupBy(
    replies.filter((r) => r.cache.status === "miss" || r.cache.status === "partial"),
    (r) => r.cache.reason
  ).sort((a, b) => (b.inputTokensNotFromCache ?? 0) - (a.inputTokensNotFromCache ?? 0));

  for (const cause of causes.slice(0, 3)) {
    lines.push(
      `${cause.name}: ${cause.replies} ${cause.replies === 1 ? "reply" : "replies"} read ${tokens(cause.inputTokensNotFromCache ?? 0)} tokens uncached (messages ${cause.messages.slice(0, 8).join(", ")}${cause.messages.length > 8 ? ", …" : ""}).`
    );
  }
  for (const tool of tools.filter((t) => t.largestOutputTokens >= 2_000).slice(0, 3)) {
    lines.push(
      `${tool.name} returned about ${tokens(tool.outputTokens)} tokens over ${tool.calls} ${tool.calls === 1 ? "call" : "calls"}; the largest was ${tokens(tool.largestOutputTokens)}, in message ${tool.largestInMessage}.`
    );
  }
  const offered = Math.max(0, ...replies.map((r) => r.context?.toolsOffered ?? 0));
  const definitions = Math.max(
    0,
    ...replies.map((r) => (r.context?.toolDefinitions ?? 0) + (r.context?.toolInstructions ?? 0))
  );

  if (offered > 0) {
    lines.push(
      `Up to ${offered} tools were offered per reply (about ${tokens(definitions)} tokens of definitions and guidance); ${tools.length} were ever used.`
    );
  }

  return lines;
}

export function buildThreadMetrics(params: {
  threadId: string;
  exportedAt: string;
  rows: readonly ThreadMetricsRow[];
}) {
  const messages: MessageMetrics[] = [];
  let question: { row: ThreadMetricsRow; tokens: number } | null = null;
  let previous: CacheTurn | null = null;
  let lastReply: { endedAtMs: number | null } | null = null;

  params.rows.forEach((row, index) => {
    const n = index + 1;

    if (!row.message) {
      // An older question must not be timed against a later reply.
      if (row.role === "user") question = null;
      if (row.role === "assistant") lastReply = { endedAtMs: time(row.createdAt) };
      messages.push({
        n,
        id: row.id,
        role: row.role,
        sentAt: row.createdAt,
        note: "This message could not be read.",
      });

      return;
    }
    if (row.role === "user") {
      const attachments = row.message.parts.filter((part) => part.type === "file").length;

      question = { row, tokens: textTokens(row.message) };
      messages.push({
        n,
        id: row.id,
        role: "user",
        sentAt: row.createdAt,
        sinceLastReplyMs: between(lastReply?.endedAtMs ?? null, time(row.createdAt)),
        inputTokens: attachments > 0 && question.tokens === 0 ? null : question.tokens,
        attachments,
      });

      return;
    }
    if (row.role !== "assistant") {
      messages.push({ n, id: row.id, role: row.role, sentAt: row.createdAt, note: "Not a reply." });

      return;
    }
    const { metrics, turn } = replyMetrics(
      n,
      { ...row, message: row.message },
      question,
      previous,
      lastReply
    );

    messages.push(metrics);
    lastReply = { endedAtMs: turn.endedAtMs };
    // A reply that recorded nothing can't be compared with; keep the last one that did.
    if (turn.cacheInput != null) previous = turn;
  });

  const replies = messages.filter(isReply);
  const tools = rollupTools(replies);
  const input = sum(replies.map((r) => r.tokens.input));
  const reported = replies.filter((r) => r.tokens.input != null && r.tokens.inputCached != null);
  const used = new Set(tools.map((tool) => tool.name));
  const offered = new Set(
    params.rows.flatMap((row) =>
      row.message ? (contextBudgetOf(row.message)?.activeToolNames ?? []) : []
    )
  );

  return {
    format: "organic.thread-metrics",
    version: 1,
    exportedAt: params.exportedAt,
    threadId: params.threadId,
    notes: [
      "No message, memory, summary or tool text is included. Null means not recorded.",
      "tokens and cache figures come from the provider. context and tool tokens are our estimates.",
      "Billed cost comes from the Gateway. Estimated cost is list price without cache-write charges, and is never added to billed cost.",
      "Models called inside a tool (a delegate, a diagram writer, a GitHub reader) are not in tokens or cost.",
      "complete: false means the reply was stopped or failed, so its last model call is missing from its totals.",
      `cache.status compares the first model call with the prompt the last reply could have left in cache, and is partial when a later call lost it. The cache is assumed to last ${ASSUMED_CACHE_LIFETIME_MS / 60_000} minutes.`,
      "cache.basis: measured means the prompts were compared piece by piece; inferred means it follows from the model, the clock or saved sizes. Replies saved before this export existed can only be inferred.",
      "Separate threads started from this one, titles, summaries and memory writes are not counted.",
    ],
    summary: {
      messages: messages.length,
      userMessages: messages.filter((m) => m.role === "user").length,
      replies: replies.length,
      repliesWithoutUsage: replies.filter((r) => r.tokens.input == null).length,
      repliesIncomplete: replies.filter((r) => r.complete === false).length,
      repliesWithPerCallRecords: replies.filter((r) => r.modelCalls.calls).length,
      firstMessageAt: params.rows.at(0)?.createdAt ?? null,
      lastMessageAt: params.rows.at(-1)?.createdAt ?? null,
      inputTokens: input,
      cachedInputTokens: sum(replies.map((r) => r.tokens.inputCached)),
      cacheWriteTokens: sum(replies.map((r) => r.tokens.inputCacheWrite)),
      outputTokens: sum(replies.map((r) => r.tokens.output)),
      ...costs(replies),
      cacheHitPercent: percent(
        sum(reported.map((r) => r.tokens.inputCached)),
        sum(reported.map((r) => r.tokens.input))
      ),
      highlights: highlights(replies, tools),
      cacheByStatus: rollupBy(replies, (r) => r.cache.status),
      cacheMissReasons: rollupBy(replies, (r) => r.cache.reason),
      models: rollupBy(replies, (r) => r.model),
      tools,
      toolsOfferedButNeverUsed: [...offered].filter((name) => !used.has(name)).sort(),
    },
    messages,
  };
}
