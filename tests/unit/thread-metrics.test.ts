import type { ModelMessage, UIMessage } from "ai";
import type { ContextBudgetEstimate } from "@/lib/chat/context-budget";
import type { CacheTurn } from "@/lib/thread-metrics/cache-reason";
import type { TurnTraceStep } from "@/lib/thread-metrics/trace";

import { describe, expect, test } from "bun:test";
import { tool } from "ai";
import { z } from "zod";

import { createThreadMetricsHandler } from "@/lib/api/admin-thread-metrics-handler";
import { explainCache, laterCallMiss } from "@/lib/thread-metrics/cache-reason";
import { buildThreadMetrics, type ThreadMetricsRow } from "@/lib/thread-metrics/export";
import { fingerprintPrompt, withTurnTrace } from "@/lib/thread-metrics/record-turn";
import { withoutTurnTrace } from "@/lib/thread-metrics/trace";
import { appendCurrentDate } from "@/lib/system-prompt/current-date";

const THREAD = "00000000-0000-4000-8000-000000000001";
const T0 = Date.parse("2026-12-26T10:00:00.000Z");
const at = (minutes: number) => new Date(T0 + minutes * 60_000).toISOString();

const lookup = (description = "Finds things") => ({
  lookup: tool({ description, inputSchema: z.object({ q: z.string() }) }),
});
const history = (...texts: string[]): ModelMessage[] =>
  texts.map((content, i) => ({ role: i % 2 ? "assistant" : "user", content }) as ModelMessage);
const print = (
  overrides: Partial<Parameters<typeof fingerprintPrompt>[0]> = {}
): ReturnType<typeof fingerprintPrompt> =>
  fingerprintPrompt({
    chatId: THREAD,
    system: "s".repeat(2_500),
    tools: lookup(),
    messages: history("a", "b", "c"),
    ...overrides,
  });

async function turn(overrides: Partial<CacheTurn> = {}): Promise<CacheTurn> {
  return {
    modelId: "anthropic/claude-opus-5.6",
    provider: "anthropic",
    startedAtMs: T0,
    endedAtMs: T0 + 10_000,
    prompt: await print(),
    firstCallInput: 10_000,
    lastCallInput: 10_000,
    cacheRead: 0,
    cacheInput: 10_000,
    ...overrides,
  };
}

describe("why the cache missed", () => {
  const next = { startedAtMs: T0 + 60_000, endedAtMs: T0 + 70_000 };
  const code = (before: CacheTurn | null, now: CacheTurn) => explainCache(before, now).reason?.code;

  test("names each cause", async () => {
    const before = await turn();

    expect(code(null, before)).toBe("first_reply");
    expect(code(before, await turn({ ...next, modelId: "openai/gpt-6.3-astra" }))).toBe(
      "model_switched"
    );
    expect(code(before, await turn({ ...next, provider: "bedrock" }))).toBe("provider_switched");
    expect(code(before, await turn({ ...next, cacheInput: 500 }))).toBe("prompt_too_short");
    expect(code(before, await turn({ startedAtMs: T0 + 3_600_000 }))).toBe("gap_too_long");
    expect(code(before, await turn(next))).toBe("unexplained");
    expect(code(before, await turn({ ...next, cacheRead: undefined }))).toBe("not_recorded");
  });

  test("places prompt changes", async () => {
    const before = await turn();
    const reason = async (change: Parameters<typeof print>[0]) =>
      explainCache(before, await turn({ ...next, prompt: await print(change) })).reason;

    expect(await reason({ system: "s".repeat(1_200) + "X" + "s".repeat(1_299) })).toMatchObject({
      code: "system_changed",
      basis: "measured",
      text: expect.stringContaining("between characters 1,000 and 2,000 of 2,500"),
    });
    expect((await reason({ tools: lookup("Finds more") }))?.text).toBe(
      "The definition of lookup changed."
    );
    expect((await reason({ tools: {} }))?.text).toBe("The tool list changed: removed lookup.");
    expect(await reason({ messages: history("a", "B", "c", "d") })).toMatchObject({
      code: "history_changed",
      text: expect.stringContaining("Message 2 of the 3"),
    });
    expect(await reason({ messages: history("a", "b", "c").slice(1) })).toMatchObject({
      code: "history_trimmed",
      text: expect.stringContaining("The oldest 1 message left"),
    });
    // Growing the conversation is not a change.
    expect((await reason({ messages: history("a", "b", "c", "d", "e") }))?.code).toBe(
      "unexplained"
    );
  });

  test("keeps the other causes, and calls full reuse a hit", async () => {
    const before = await turn();
    const both = explainCache(
      before,
      await turn({ startedAtMs: T0 + 3_600_000, modelId: "openai/gpt-6.3-astra" })
    );

    expect(both.alsoChanged.map((r) => r.code)).toEqual(["gap_too_long"]);
    expect(explainCache(before, await turn({ ...next, cacheRead: 9_500 })).status).toBe("hit");
  });

  test("a long gap outranks the hour stamp it also moved", async () => {
    const system = (hour: number) =>
      `${appendCurrentDate("s".repeat(2_500), new Date(Date.UTC(2026, 11, 26, hour)))}\nRuntime: sha=a time=${hour}`;
    const before = await turn({ prompt: await print({ system: system(10) }) });
    const later = { prompt: await print({ system: system(14) }) };
    const cold = explainCache(before, await turn({ ...later, startedAtMs: T0 + 4 * 3_600_000 }));

    expect(cold.reason?.code).toBe("gap_too_long");
    expect(cold.alsoChanged.map((r) => r.code)).toEqual(["hour_changed"]);

    const soon = explainCache(before, await turn({ ...next, ...later, cacheRead: 3_000 }));

    expect(soon.reason?.code).toBe("hour_changed");
    expect(soon.alsoChanged).toEqual([]);
  });

  test("a change at the start of the prompt outranks the gap", async () => {
    const result = explainCache(
      await turn(),
      await turn({ startedAtMs: T0 + 3_600_000, prompt: await print({ tools: {} }) })
    );

    expect(result.reason?.code).toBe("tools_changed");
    expect(result.alsoChanged.map((r) => r.code)).toEqual(["gap_too_long"]);
  });

  test("doesn't call a reply the first when an earlier one recorded nothing", async () => {
    const now = await turn();

    expect(explainCache(null, now, { endedAtMs: T0 - 1_000 }).reason?.code).toBe(
      "previous_not_recorded"
    );
    expect(explainCache(null, { ...now, cacheRead: 6_000 }).reason?.text).toContain(
      "cached by another conversation"
    );
  });

  test("measures the gap from the last reply, recorded or not", async () => {
    const result = explainCache(await turn(), await turn({ startedAtMs: T0 + 21 * 60_000 }), {
      endedAtMs: T0 + 20 * 60_000,
    });

    expect(result.reason?.code).toBe("unexplained");
  });

  test("names the later call that lost the cache", () => {
    const step = (input: number, read: number, provider = "anthropic"): TurnTraceStep => ({
      inputTokens: input,
      cacheReadTokens: read,
      provider,
      tools: [],
    });

    expect(laterCallMiss([step(10_000, 9_000), step(60_000, 10_000)])).toBeNull();
    expect(laterCallMiss([step(10_000, 9_000), step(60_000, 0)])).toMatchObject({
      code: "later_call_missed",
      basis: "inferred",
      text: expect.stringContaining("Model call 2 of 2 reused 0 of the 10,000 tokens"),
    });
    expect(laterCallMiss([step(10_000, 9_000), step(60_000, 0, "bedrock")])).toMatchObject({
      basis: "measured",
      text: expect.stringContaining("moved from anthropic to bedrock"),
    });
  });

  test("tells a cold cache from one that lost only the last reply's tool steps", async () => {
    const before = await turn({ lastCallInput: 30_000 });
    const result = explainCache(
      before,
      await turn({ ...next, firstCallInput: 31_000, cacheInput: 31_000, cacheRead: 9_800 })
    );

    expect(result.status).toBe("partial");
    expect(result.reason?.code).toBe("last_reply_reread");
    expect(result.reason?.text).toContain("20,000 tokens");
  });

  test("replies without fingerprints are inferred, never called measured", async () => {
    const old = { prompt: undefined, systemTokens: 900, windowStartId: "m1" };
    const result = explainCache(
      await turn(old),
      await turn({ ...next, ...old, systemTokens: 950, windowStartId: "m3" })
    );

    expect([result.reason, ...result.alsoChanged].map((r) => [r?.code, r?.basis])).toEqual([
      ["history_trimmed", "inferred"],
      ["system_changed", "inferred"],
    ]);
  });
});

function budget(lastTurn: Partial<NonNullable<ContextBudgetEstimate["lastTurn"]>>) {
  return {
    modelId: "auto",
    resolvedModelId: "anthropic/claude-opus-5.6",
    nextSubmitTokens: 7_000,
    packedMessageCount: 3,
    activeToolNames: ["lookup", "unused"],
    segments: [
      { id: "draft", label: "", color: "", tokens: 12 },
      { id: "system", label: "", color: "", tokens: 4_000 },
      { id: "tools", label: "", color: "", tokens: 2_000 },
      { id: "memory", label: "", color: "", tokens: 300 },
    ],
    lastTurn: { inputTokens: 7_000, memoryTokens: 300, memoriesInjected: 4, ...lastTurn },
  } as unknown as ContextBudgetEstimate;
}

const SECRET = "private words that must never be exported";

function row(
  id: string,
  role: "user" | "assistant",
  minutes: number,
  parts: unknown[]
): ThreadMetricsRow {
  return {
    id,
    role,
    createdAt: at(minutes),
    message: { id, role, parts } as unknown as UIMessage,
  };
}

const STEPS: TurnTraceStep[] = [
  {
    inputTokens: 8_000,
    cacheReadTokens: 0,
    outputTokens: 40,
    costUsd: 0.01,
    provider: "anthropic",
    finishReason: "tool-calls",
    stepMs: 1_500,
    firstOutputMs: 400,
    tools: [{ id: "c1", name: "lookup", ms: 900 }],
  },
  {
    inputTokens: 14_000,
    cacheReadTokens: 8_000,
    outputTokens: 60,
    costUsd: 0.02,
    provider: "anthropic",
    finishReason: "stop",
    stepMs: 2_000,
    tools: [],
  },
];

async function thread(): Promise<ThreadMetricsRow[]> {
  const saved = await withTurnTrace(
    budget({
      usage: {
        inputTokens: 22_000,
        cachedInputTokens: 8_000,
        outputTokens: 100,
        costUsd: 0.03,
        costSource: "gateway",
        modelCalls: 2,
        complete: true,
      },
    }),
    {
      startedAt: at(0.05),
      effort: "high",
      steps: STEPS,
      chatId: THREAD,
      system: SECRET,
      tools: lookup(SECRET),
      messages: history(SECRET),
    }
  );

  return [
    row("u1", "user", 0, [{ type: "text", text: SECRET }]),
    row("a1", "assistant", 1, [
      {
        type: "tool-lookup",
        toolCallId: "c1",
        state: "output-available",
        input: { q: SECRET },
        output: { found: SECRET.repeat(300) },
      },
      { type: "text", text: SECRET },
      { type: "data-context-budget", id: "context-budget", data: saved },
    ]),
    row("u2", "user", 30, [{ type: "text", text: "Again" }]),
    // Saved before calls were recorded.
    row("a2", "assistant", 31, [
      { type: "text", text: "Done" },
      {
        type: "data-context-budget",
        id: "context-budget",
        data: budget({
          usage: { inputTokens: 9_000, cachedInputTokens: 0, modelCalls: 1, complete: true },
        }),
      },
    ]),
    { id: "bad", role: "assistant", createdAt: at(32), message: null },
    row("a3", "assistant", 33, [{ type: "text", text: "No record" }]),
  ];
}

describe("buildThreadMetrics", () => {
  test("tells the thread message by message, without any of its text", async () => {
    const metrics = buildThreadMetrics({
      threadId: THREAD,
      exportedAt: at(60),
      rows: await thread(),
    });
    const [user, first, , second, unreadable, bare] = metrics.messages as unknown as Record<
      string,
      unknown
    >[];

    const { toolDefinitions } = first.context as { toolDefinitions: number };

    expect(toolDefinitions).toBeGreaterThan(10);
    expect(JSON.stringify(metrics)).not.toContain("private words");
    expect(metrics.messages.map((m) => m.n)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(user).toMatchObject({ role: "user", sentAt: at(0), sinceLastReplyMs: null });
    expect(first).toMatchObject({
      model: "anthropic/claude-opus-5.6",
      chosenByAuto: true,
      provider: "anthropic",
      effort: "high",
      tokens: { input: 22_000, inputCached: 8_000, inputUncached: 14_000, output: 100 },
      context: {
        userMessage: 12,
        systemPrompt: 4_000,
        memories: 300,
        unaccounted: 1_000 - toolDefinitions,
        toolDefinitions,
      },
      cache: { hitPercent: 36.4, status: "miss", reason: "first_reply" },
      timing: { totalMs: 3_500, source: "measured", firstOutputMs: 400, toolsMs: 900 },
    });
    expect(first.tools).toMatchObject([
      { name: "lookup", ms: 900, modelCall: 1, outputTokens: expect.any(Number) },
    ]);
    expect(second).toMatchObject({
      tokens: { output: null },
      cache: { status: "miss", reason: "gap_too_long", basis: "inferred" },
      timing: { totalMs: 60_000, source: "saved_times" },
      modelCalls: { count: 1, calls: null },
    });
    expect(unreadable.note).toBe("This message could not be read.");
    expect(bare).toMatchObject({
      tokens: { input: null },
      costUsd: null,
      context: null,
      cache: { status: "not_reported" },
    });
  });

  test("a stopped reply says so and keeps what its finished calls cost", async () => {
    const rows = await thread();
    const data = (rows[1].message!.parts.at(-1) as unknown as { data: ContextBudgetEstimate }).data;

    data.lastTurn!.usage = { modelCalls: 3, complete: false };
    const metrics = buildThreadMetrics({ threadId: THREAD, exportedAt: at(60), rows });

    expect(metrics.messages[1]).toMatchObject({
      complete: false,
      finishReason: "interrupted",
      tokens: { input: 22_000, inputCached: 8_000, output: 100 },
      costUsd: 0.03,
      costSource: "gateway",
      timing: { source: "saved_times", beforeModelMs: 3_000 },
    });
    expect(metrics.summary.repliesIncomplete).toBe(1);
  });

  test("keeps billed and estimated cost apart, and cache writes out of fresh input", async () => {
    const rows = await thread();
    const data = (rows[4 - 1].message!.parts.at(-1) as unknown as { data: ContextBudgetEstimate })
      .data;

    data.lastTurn!.usage = {
      inputTokens: 20_000,
      cachedInputTokens: 0,
      cacheWriteTokens: 18_000,
      costUsd: 0.5,
      costSource: "estimate",
      modelCalls: 1,
      complete: true,
    };
    const metrics = buildThreadMetrics({ threadId: THREAD, exportedAt: at(60), rows });

    expect(metrics.messages[3]).toMatchObject({
      tokens: { inputCacheWrite: 18_000, inputUncached: 2_000 },
    });
    expect(metrics.summary).toMatchObject({
      billedCostUsd: 0.03,
      estimatedCostUsd: 0.5,
      repliesWithoutCost: 1,
    });
  });

  test("a message with only a file has an unknown size, not zero", () => {
    const rows = [row("u", "user", 0, [{ type: "file", mediaType: "image/png", url: "data:," }])];

    expect(
      buildThreadMetrics({ threadId: THREAD, exportedAt: at(1), rows }).messages[0]
    ).toMatchObject({ inputTokens: null, attachments: 1 });
  });

  test("rolls up tools, causes and unused tools", async () => {
    const { summary } = buildThreadMetrics({
      threadId: THREAD,
      exportedAt: at(60),
      rows: await thread(),
    });

    expect(summary).toMatchObject({
      messages: 6,
      replies: 3,
      repliesWithoutUsage: 1,
      inputTokens: 31_000,
      cacheHitPercent: 25.8,
      toolsOfferedButNeverUsed: ["unused"],
    });
    expect(summary.tools).toMatchObject([
      { name: "lookup", calls: 1, failed: 0, largestInMessage: 2 },
    ]);
    expect(summary.highlights.some((line) => line.startsWith("lookup returned about"))).toBe(true);
    expect(summary.cacheMissReasons.map((r) => r.name)).toContain("gap_too_long");
  });

  test("an empty thread is valid", () => {
    expect(
      buildThreadMetrics({ threadId: THREAD, exportedAt: at(0), rows: [] }).summary
    ).toMatchObject({ messages: 0, inputTokens: null, cacheHitPercent: null, highlights: [] });
  });
});

describe("withTurnTrace", () => {
  test("loading a thread leaves the record behind", async () => {
    const reply = (await thread())[1].message!;

    expect(JSON.stringify(reply)).toContain('"trace"');
    expect(JSON.stringify(withoutTurnTrace(reply))).not.toContain('"trace"');
    expect(JSON.stringify(withoutTurnTrace(reply))).toContain('"costUsd":0.03');
  });

  test("a prompt that can't be fingerprinted still saves its calls", async () => {
    const circular: Record<string, unknown> = {};

    circular.self = circular;
    const saved = await withTurnTrace(budget({}), {
      startedAt: at(0),
      steps: STEPS,
      chatId: THREAD,
      system: "",
      tools: {},
      messages: [circular as unknown as ModelMessage],
    });

    expect(saved?.lastTurn?.trace?.steps).toHaveLength(2);
    expect(saved?.lastTurn?.trace?.prompt).toBeUndefined();
  });

  test("fingerprints differ between threads and stay small", async () => {
    const a = await print();
    const b = await print({ chatId: "other" });

    expect(a.history.hashes).not.toBe(b.history.hashes);
    const long = await print({ messages: history(...Array.from({ length: 900 }, String)) });

    expect(long.history.count).toBe(900);
    expect(long.history.hashes.length).toBe(400 * 8);
  });
});

describe("GET /api/admin/threads/[id]/metrics", () => {
  const admin = { clerkUserId: "clerk", sbUserId: "owner" };
  const call = (
    deps: Partial<Parameters<typeof createThreadMetricsHandler>[0]> = {},
    id = THREAD
  ) =>
    createThreadMetricsHandler({
      requireAdmin: async () => admin,
      read: async () => [],
      now: () => new Date(T0),
      ...deps,
    })(new Request("http://localhost"), { params: Promise.resolve({ id }) });

  test("only an admin, and only their own thread", async () => {
    const asked: string[][] = [];
    const read = async (...args: string[]) => {
      asked.push(args);

      return null;
    };

    expect((await call({ requireAdmin: async () => null, read })).status).toBe(403);
    expect((await call({ read }, "not-an-id")).status).toBe(404);
    expect(asked).toEqual([]);
    expect((await call({ read })).status).toBe(404);
    expect(asked).toEqual([[THREAD, "owner"]]);
  });

  test("downloads uncached JSON and hides failures", async () => {
    const ok = await call();

    expect(ok.headers.get("Cache-Control")).toBe("no-store");
    expect(ok.headers.get("Content-Disposition")).toBe(
      'attachment; filename="thread-metrics-00000000-2026-12-26.json"'
    );
    expect(((await ok.json()) as { format: string }).format).toBe("organic.thread-metrics");
    const failed = await call({
      read: async () => {
        throw new Error("secret database detail");
      },
    });

    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain("secret");
  });
});
