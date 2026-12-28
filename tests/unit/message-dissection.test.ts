import type { UIMessage } from "ai";
import type { ContextBudgetEstimate } from "@/lib/chat/context-budget";

import { describe, expect, test } from "bun:test";

import { contextMessageIdsFor, CONTEXT_MESSAGE_IDS_CAP } from "@/lib/api/main-chat-context-budget";
import { formatGatewayUsd, formatTokens, formatUsd } from "@/lib/dissection/format";
import { buildMessageDissection, costBreakdown } from "@/lib/dissection/model";
import {
  fitsOneLine,
  heuristicTitle,
  normalizeModelTitle,
  storedDissectionTitle,
} from "@/lib/dissection/title";
import { withDissectionTitle } from "@/lib/dissection/title-server";

const text = (id: string, role: UIMessage["role"], body: string): UIMessage => ({
  id,
  role,
  parts: [{ type: "text", text: body }],
});

const budget = (overrides: Partial<ContextBudgetEstimate> = {}): ContextBudgetEstimate => ({
  modelId: "organic-llm/auto",
  resolvedModelId: "google/gemini-4-neon",
  contextWindowTokens: 1_000_000,
  reservedOutputTokens: 8_000,
  inputBudgetTokens: 992_000,
  nextSubmitTokens: 12_000,
  remainingInputTokens: 980_000,
  fillRatio: 0.012,
  contextMessageLimit: 50,
  packedMessageCount: 2,
  totalThreadMessages: 4,
  includesRollingSummary: false,
  segments: [
    { id: "system", label: "System", tokens: 4_000, color: "red" },
    { id: "messages", label: "Messages", tokens: 8_000, color: "blue" },
    { id: "free", label: "Free", tokens: 980_000, color: "grey" },
  ],
  activeToolNames: ["web_search", "delegate_to_model"],
  memoriesInjected: 3,
  lastTurn: {
    inputTokens: 12_000,
    memoryTokens: 400,
    memoriesInjected: 3,
    contextMessageIds: ["u1", "a1", "u2"],
    usage: {
      inputTokens: 10_000,
      cachedInputTokens: 8_000,
      outputTokens: 1_000,
      costUsd: 0.02,
      costSource: "gateway",
      modelCalls: 2,
      complete: true,
    },
  },
  source: "server",
  ...overrides,
});

describe("dissection title", () => {
  test("a reply that fits on one line is its own title, no model needed", () => {
    expect(fitsOneLine("Yes, ship it.")).toBe(true);
    expect(heuristicTitle("**Yes**, ship it.")).toEqual({
      title: "Yes, ship it",
      source: "verbatim",
    });
    expect(fitsOneLine("First line\nSecond line")).toBe(false);
  });

  test("longer replies use the first heading, else the first sentence or clause", () => {
    expect(heuristicTitle("Intro words here.\n\n## Pricing the lab tier\nMore.").title).toBe(
      "Pricing the lab tier"
    );
    expect(
      heuristicTitle(
        "Gemini 4 Neon is the strongest fit for ideation work. It also costs less.\n\nMore detail follows."
      ).title
    ).toBe("Gemini 4 Neon is the strongest fit for ideation work");
  });

  test("the heuristic is instant even for very long replies", () => {
    const long = `${"word ".repeat(20_000)}\n\nend`;
    // Best of five: one cold-JIT or GC pause under a busy full-suite run measured 160ms for a
    // call that takes ~4ms on the Pi. A backtracking regex would be slow on every run, not one.
    const runs = Array.from({ length: 5 }, () => {
      const started = performance.now();

      heuristicTitle(long);

      return performance.now() - started;
    });

    expect(Math.min(...runs)).toBeLessThan(50);
  });

  test("model output is cleaned to one line", () => {
    expect(normalizeModelTitle('"Title: Pinning Neon for ideation."\nextra')).toBe(
      "Pinning Neon for ideation"
    );
    expect(normalizeModelTitle("   ")).toBeNull();
  });

  test("a stored title round-trips through the message part, replacing an older one", () => {
    const reply = text("a2", "assistant", "Long reply body.\nSecond line.");
    const once = withDissectionTitle(reply, { title: "First", source: "model" });
    const twice = withDissectionTitle(once, { title: "Second", source: "model" });

    expect(twice.parts.filter((p) => p.type === "data-dissection")).toHaveLength(1);
    expect(storedDissectionTitle(twice)).toEqual({ title: "Second", source: "model" });
  });
});

describe("dissection model", () => {
  const thread = [
    text("u1", "user", "Help me ideate a product"),
    text("a1", "assistant", "Here are three directions."),
    text("u2", "user", "Go deeper on the second"),
  ];

  test("lists exactly the recorded window, marks the prompt, and reads model and usage", () => {
    const reply: UIMessage = {
      id: "a2",
      role: "assistant",
      parts: [
        { type: "text", text: "Deeper take." },
        { type: "data-context-budget", id: "context-budget", data: budget() } as never,
      ],
    };
    const d = buildMessageDissection({ message: reply, threadMessages: [...thread, reply] });

    expect(d.recorded).toBe(true);
    expect(d.model).toEqual({ id: "google/gemini-4-neon", name: "Gemini 4 Neon", viaAuto: true });
    expect(d.context.exact).toBe(true);
    expect(d.context.messages.map((m) => m.id)).toEqual(["u1", "a1", "u2"]);
    expect(d.context.messages.at(-1)?.isPrompt).toBe(true);
    expect(d.segments.map((s) => s.id)).toEqual(["system", "messages"]);
    expect(d.cacheHitRatio).toBeCloseTo(0.8);
    expect(d.cost.totalUsd).toBe(0.02);
    expect(d.cost.totalSource).toBe("gateway");
    expect(d.memories.injected).toBe(3);
    expect(d.runtime).toBeNull();
  });

  test("surfaces a recorded runtime snapshot for admin diagnostics", () => {
    const reply: UIMessage = {
      id: "a2",
      role: "assistant",
      parts: [
        { type: "text", text: "Deeper take." },
        {
          type: "data-context-budget",
          id: "context-budget",
          data: {
            ...budget(),
            runtime: {
              deployment: "aetherion",
              sha: "89e5c90",
              version: "0.29.0",
              modelRoute: "google/gemini-4-neon",
              memory: "available",
              timeHourUtc: "2026-12-13T08:00Z",
            },
          },
        } as never,
      ],
    };
    const d = buildMessageDissection({ message: reply, threadMessages: [...thread, reply] });

    expect(d.runtime).toEqual({
      deployment: "aetherion",
      sha: "89e5c90",
      version: "0.29.0",
      modelRoute: "google/gemini-4-neon",
      memory: "available",
      timeHourUtc: "2026-12-13T08:00Z",
    });
  });

  test("ids it no longer holds are counted, not invented", () => {
    const reply: UIMessage = {
      id: "a2",
      role: "assistant",
      parts: [
        {
          type: "data-context-budget",
          id: "context-budget",
          data: budget({
            lastTurn: { ...budget().lastTurn!, contextMessageIds: ["gone", "u1", "u2"] },
          }),
        } as never,
      ],
    };
    const d = buildMessageDissection({ message: reply, threadMessages: [...thread, reply] });

    expect(d.context.unavailable).toBe(1);
    expect(d.context.messages.map((m) => m.id)).toEqual(["u1", "u2"]);
  });

  test("older replies without ids fall back to position and say so", () => {
    const old = budget();

    delete old.lastTurn!.contextMessageIds;
    const reply: UIMessage = {
      id: "a2",
      role: "assistant",
      parts: [{ type: "data-context-budget", id: "context-budget", data: old } as never],
    };
    const d = buildMessageDissection({ message: reply, threadMessages: [...thread, reply] });

    expect(d.context.exact).toBe(false);
    expect(d.context.messages.map((m) => m.id)).toEqual(["a1", "u2"]);
  });

  test("a reply saved before context was recorded still opens", () => {
    const reply = text("a2", "assistant", "Old reply.");
    const d = buildMessageDissection({ message: reply, threadMessages: [...thread, reply] });

    expect(d.recorded).toBe(false);
    expect(d.usage).toBeNull();
    expect(d.cost.totalUsd).toBeNull();
  });

  test("delegate calls surface as other models called, with their usage", () => {
    const reply: UIMessage = {
      id: "a2",
      role: "assistant",
      parts: [
        {
          type: "tool-delegate_to_model",
          toolCallId: "t1",
          state: "output-available",
          input: {},
          output: {
            model: "google/gemini-3.5-flash-lite",
            lane: "fast",
            text: "x",
            usage: { inputTokens: 1200, outputTokens: 300 },
          },
        } as never,
        { type: "tool-web_search", toolCallId: "t2", state: "output-error", input: {} } as never,
      ],
    };
    const d = buildMessageDissection({ message: reply, threadMessages: [reply] });

    expect(d.tools.called[0]?.delegate).toEqual({
      modelId: "google/gemini-3.5-flash-lite",
      modelName: "Gemini 3.5 Flash Lite",
      lane: "fast",
      inputTokens: 1200,
      outputTokens: 300,
    });
    expect(d.tools.called[1]).toMatchObject({ name: "web_search", state: "output-error" });
  });
});

describe("cost breakdown", () => {
  test("keeps provider token totals and only Gateway-billed money", () => {
    const cost = costBreakdown({
      inputTokens: 1_000_000,
      cachedInputTokens: 400_000,
      cacheWriteTokens: 12_000,
      outputTokens: 100_000,
      costUsd: 0.1304,
      costSource: "gateway",
      modelCalls: 1,
      complete: true,
    });

    expect(cost.uncachedInput.tokens).toBe(588_000);
    expect(cost.cachedInput.tokens).toBe(400_000);
    expect(cost.cacheWrite.tokens).toBe(12_000);
    expect(cost.output.tokens).toBe(100_000);
    expect(cost.totalUsd).toBe(0.1304);
    expect(cost.totalSource).toBe("gateway");
    expect(cost).not.toHaveProperty("uncachedInput.usd");
  });

  test("list-price estimates never become dissection money", () => {
    const cost = costBreakdown({
      inputTokens: 1_000_000,
      cachedInputTokens: 400_000,
      outputTokens: 100_000,
      costUsd: 3.5,
      costSource: "estimate",
      modelCalls: 2,
      complete: true,
    });

    expect(cost.uncachedInput.tokens).toBeNull();
    expect(cost.totalUsd).toBeNull();
    expect(cost.totalSource).toBeNull();
  });

  test("zero Gateway cost stays zero; missing cost stays unavailable", () => {
    expect(
      costBreakdown({
        inputTokens: 10,
        cachedInputTokens: 0,
        outputTokens: 1,
        costUsd: 0,
        costSource: "gateway",
        modelCalls: 1,
        complete: true,
      })
    ).toMatchObject({ totalUsd: 0, totalSource: "gateway" });
    expect(
      costBreakdown({
        inputTokens: 10,
        outputTokens: 1,
        modelCalls: 1,
        complete: false,
      })
    ).toMatchObject({ totalUsd: null, totalSource: null, cachedInput: { tokens: null } });
  });

  test("unknown provider fields stay unknown instead of reading as zero", () => {
    const cost = costBreakdown({
      inputTokens: 1000,
      outputTokens: 10,
      modelCalls: 1,
      complete: true,
    });

    expect(cost.cachedInput.tokens).toBeNull();
    expect(cost.cacheWrite.tokens).toBeNull();
    expect(cost.uncachedInput.tokens).toBeNull();
  });

  test("never shows an interrupted or malformed Gateway total", () => {
    const incomplete = {
      costSource: "gateway" as const,
      costUsd: 0.23,
      modelCalls: 2,
      complete: false,
      uncachedInputTokens: 58,
    };
    expect(costBreakdown(incomplete)).toMatchObject({
      totalUsd: null,
      totalSource: null,
      uncachedInput: { tokens: 58 },
    });
    for (const costUsd of [undefined, Number.NaN, -1]) {
      expect(costBreakdown({ ...incomplete, complete: true, costUsd }).totalSource).toBeNull();
    }
  });

  test("formats compact and Gateway amounts without inventing precision", () => {
    expect(formatUsd(0.00042)).toBe("$0.0004");
    expect(formatUsd(0.0234)).toBe("$0.023");
    expect(formatUsd(null)).toBe("—");
    expect(formatGatewayUsd(0.1304)).toBe("$0.1304");
    expect(formatGatewayUsd(0.00000012)).toBe("$0.00000012");
    expect(formatGatewayUsd(0.1 + 0.2)).toBe("$0.3");
    expect(formatGatewayUsd(0)).toBe("$0");
    expect(formatGatewayUsd(null)).toBe("—");
    expect(formatTokens(12_345)).toBe("12.3k");
    expect(formatTokens(950)).toBe("950");
  });
});

describe("context message ids", () => {
  test("record the packed window, newest last, capped", () => {
    const window = Array.from({ length: CONTEXT_MESSAGE_IDS_CAP + 5 }, (_, i) =>
      text(`m${i}`, i % 2 ? "assistant" : "user", "x")
    );
    const ids = contextMessageIdsFor(window);

    expect(ids).toHaveLength(CONTEXT_MESSAGE_IDS_CAP);
    expect(ids.at(-1)).toBe(`m${CONTEXT_MESSAGE_IDS_CAP + 4}`);
  });
});

describe("tool output breakdown", () => {
  test("splits the Tool outputs segment per tool, biggest first, and adds up to it", async () => {
    const { toolOutputBreakdown } = await import("@/lib/dissection/tool-breakdown");
    const { getMessageToolPartsForTokenEstimate } = await import("@/lib/chat/context-budget");
    const { approximateTokenCount } = await import("@/lib/chat/approximate-token-count");
    const history: UIMessage = {
      id: "a1",
      role: "assistant",
      parts: [
        { type: "reasoning", text: "thinking ".repeat(50) } as never,
        {
          type: "tool-get_full_chat_history",
          toolCallId: "t1",
          state: "output-available",
          input: {},
          output: { messages: "x".repeat(4000) },
        } as never,
        {
          type: "tool-web_search",
          toolCallId: "t2",
          state: "output-available",
          input: { query: "q" },
          output: { results: "y".repeat(400) },
        } as never,
        {
          type: "tool-web_search",
          toolCallId: "t3",
          state: "output-available",
          input: { query: "r" },
          output: { results: "z".repeat(800) },
        } as never,
        { type: "text", text: "visible answer" },
      ],
    };
    const breakdown = toolOutputBreakdown([history]);

    expect(breakdown.rows.map((r) => r.name)).toEqual([
      "get_full_chat_history",
      "web_search",
      "Reasoning",
    ]);
    expect(breakdown.rows[1]).toMatchObject({ calls: 2, kind: "tool" });
    expect(breakdown.rows[1]!.largestCallTokens).toBeLessThan(breakdown.rows[1]!.tokens);
    expect(breakdown.rows[0]!.outputTokens).toBeGreaterThan(900);
    // Within a few tokens of the segment estimate (part-by-part vs one array).
    expect(
      Math.abs(
        breakdown.totalTokens - approximateTokenCount(getMessageToolPartsForTokenEstimate(history))
      )
    ).toBeLessThan(5);
  });
});
