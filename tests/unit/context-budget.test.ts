import { describe, expect, test } from "bun:test";

import type { UIMessage } from "ai";
import { encodingForModel } from "js-tiktoken";

import { resolveChatModelId } from "@/lib/api/resolve-chat-model";
import { arcadiaIdleCompactOptions, type StampedUIMessage } from "@/lib/chat/arcadia-idle-compaction";
import { selectArcadiaContextMessages, sumMessagesTokens } from "@/lib/chat/arcadia-token-context";
import {
  approximateDraftTokens,
  composeContextBudget,
  computeContextBudget,
  computeNewThreadDefaultBudget,
  countContextMessages,
  countContextMessagesSync,
  ESTIMATED_SYSTEM_PROMPT_TOKENS,
  finalizeContextBudget,
  formatMemoryPackLabel,
  getContextComposition,
  getContextHeadroomTurns,
  getLatestContextBudgetFromMessages,
  getMessageToolPartsForTokenEstimate,
  getModelContextWindowTokens,
  getThreadContextCoverage,
  mergePreservedLastTurn,
  scaffoldFromStreamBudget,
  withLastTurnSnapshot,
  type ComposeContextBudgetParams,
  type ContextBudgetScaffold,
} from "@/lib/chat/context-budget";
import { estimateDraftTokens, messageTextTokenCountSync } from "@/lib/chat/token-count";
import { estimateTokenCountSync } from "@/lib/chat/tokenizer";
import { AUTO_CHAT_MODEL_ID, AUTO_RESOLVED_SONNET_MODEL_ID } from "@/lib/schemas/chat";

function userMessage(text: string, id = "u1"): UIMessage {
  return {
    id,
    role: "user",
    parts: [{ type: "text", text }],
  };
}

function assistantWithToolOutput(): UIMessage {
  return {
    id: "a1",
    role: "assistant",
    parts: [
      { type: "text", text: "Here are the results." },
      {
        type: "tool-invocation",
        toolCallId: "call-1",
        toolName: "web_search",
        state: "output-available",
        input: { query: "weather" },
        output: { summary: "Sunny and warm in San Francisco today." },
      },
    ],
  };
}

function fixtureScaffold(overrides: Partial<ContextBudgetScaffold> = {}): ContextBudgetScaffold {
  return {
    systemTokens: 3_400,
    toolsTokens: 1_100,
    summaryTokens: 0,
    memoryTokens: 0,
    activeToolNames: ["manage_tasks"],
    contextMessageLimit: 10,
    source: "server",
    ...overrides,
  };
}

/** A user message whose text counts how often it is read, i.e. tokenized. */
function readCountedMessage(id: string, reads: Map<string, number>): UIMessage {
  return {
    id,
    role: "user",
    parts: [
      {
        type: "text",
        get text() {
          reads.set(id, (reads.get(id) ?? 0) + 1);

          return `Turn ${id}`;
        },
      },
    ],
  };
}

/** Compose as the meter does: thread counts cached first, the draft counted exactly. */
function composeCounted(params: ComposeContextBudgetParams) {
  countContextMessagesSync(
    {
      threadMessages: params.threadMessages,
      experience: params.experience,
      contextMessageLimit: params.scaffold.contextMessageLimit,
      lastSummarizedMessageId: params.scaffold.lastSummarizedMessageId ?? null,
    },
    estimateTokenCountSync
  );

  return composeContextBudget({ ...params, draftTokens: estimateDraftTokens(params.draftText) });
}

describe("computeContextBudget", () => {
  test("counts draft text toward next submit total", () => {
    const budget = computeContextBudget({
      countTokens: estimateTokenCountSync,
      modelId: "openai/gpt-6-sol",
      threadMessages: [userMessage("Hello there")],
      draftText: "What is next?",
      memoryEnabled: false,
      webSearchEnabled: false,
      messageSearchEnabled: false,
    });

    expect(budget.nextSubmitTokens).toBeGreaterThan(estimateTokenCountSync("Hello there"));
    expect(budget.segments.find((s) => s.id === "draft")?.tokens).toBeGreaterThan(0);
  });

  test("adds rolling summary when thread exceeds last-N window", () => {
    const thread = Array.from({ length: 12 }, (_, i) => userMessage(`Turn ${i + 1}`, `u${i}`));
    const budget = computeContextBudget({
      countTokens: estimateTokenCountSync,
      modelId: "anthropic/claude-sonnet-5",
      threadMessages: thread,
      draftText: "",
      contextMessageLimit: 10,
      memoryEnabled: false,
      webSearchEnabled: false,
      messageSearchEnabled: false,
    });

    expect(budget.includesRollingSummary).toBe(true);
    expect(budget.packedMessageCount).toBe(10);
    expect(budget.segments.find((s) => s.id === "summary")?.tokens).toBeGreaterThan(0);
  });

  test("counts tool output parts in a dedicated segment", () => {
    const budget = computeContextBudget({
      countTokens: estimateTokenCountSync,
      modelId: "openai/gpt-6-sol",
      threadMessages: [assistantWithToolOutput()],
      draftText: "",
      memoryEnabled: false,
      webSearchEnabled: false,
      messageSearchEnabled: false,
    });

    expect(getMessageToolPartsForTokenEstimate(assistantWithToolOutput())).not.toBe("");
    expect(budget.segments.find((segment) => segment.id === "tool_output")?.tokens).toBeGreaterThan(
      0
    );
  });

  test("reserves output tokens from the model window", () => {
    const window = getModelContextWindowTokens("openai/gpt-6-sol");
    const budget = computeContextBudget({
      countTokens: estimateTokenCountSync,
      modelId: "openai/gpt-6-sol",
      threadMessages: [],
      draftText: "",
      memoryEnabled: false,
      webSearchEnabled: false,
      messageSearchEnabled: false,
    });

    expect(budget.inputBudgetTokens).toBeLessThan(window);
    expect(budget.reservedOutputTokens).toBeGreaterThan(0);
  });
});

describe("computeNewThreadDefaultBudget", () => {
  test("defaults to system prompt and tool overhead only", () => {
    const budget = computeNewThreadDefaultBudget({
      modelId: "openai/gpt-6-sol",
      memoryEnabled: false,
      webSearchEnabled: false,
      messageSearchEnabled: false,
    });

    expect(budget.source).toBe("default");
    expect(budget.packedMessageCount).toBe(0);
    expect(budget.totalThreadMessages).toBe(0);
    expect(budget.segments.find((s) => s.id === "system")?.tokens).toBe(
      ESTIMATED_SYSTEM_PROMPT_TOKENS
    );
    expect(budget.segments.find((s) => s.id === "messages")).toBeUndefined();
  });

  test("resolves Auto to Sonnet for window sizing", () => {
    const budget = computeNewThreadDefaultBudget({
      modelId: AUTO_CHAT_MODEL_ID,
      memoryEnabled: false,
      webSearchEnabled: false,
      messageSearchEnabled: false,
    });

    expect(budget.resolvedModelId).toBe(AUTO_RESOLVED_SONNET_MODEL_ID);
    expect(budget.contextWindowTokens).toBe(
      getModelContextWindowTokens(AUTO_RESOLVED_SONNET_MODEL_ID)
    );
  });
});

describe("composeContextBudget", () => {
  test("matches finalize math for the same scaffold + message tokens", () => {
    const thread = [userMessage("Hello there"), assistantWithToolOutput()];
    const draftText = "What is next?";
    const scaffold = fixtureScaffold({
      systemTokens: 3_512,
      toolsTokens: 1_240,
      summaryTokens: 80,
      memoryTokens: 900,
      memoriesInjected: 0,
      activeToolNames: ["manage_tasks", "web_search"],
    });

    const composed = composeCounted({
      scaffold,
      threadMessages: thread,
      draftText,
      modelId: "openai/gpt-6-sol",
    });

    expect(composed.source).toBe("client");
    expect(composed.segments.find((s) => s.id === "system")?.tokens).toBe(scaffold.systemTokens);
    expect(composed.segments.find((s) => s.id === "tools")?.tokens).toBe(scaffold.toolsTokens);
    expect(composed.segments.find((s) => s.id === "summary")?.tokens).toBe(scaffold.summaryTokens);
    expect(composed.segments.find((s) => s.id === "memory")?.tokens).toBe(scaffold.memoryTokens);
    expect(composed.activeToolNames).toEqual(scaffold.activeToolNames);
    expect(composed.totalThreadMessages).toBe(2);
    expect(composed.segments.find((s) => s.id === "draft")?.tokens).toBeGreaterThan(0);
    expect(composed.segments.find((s) => s.id === "messages")?.tokens).toBeGreaterThan(0);
    expect(composed.segments.find((s) => s.id === "tool_output")?.tokens).toBeGreaterThan(0);
  });

  test("packs only the last N messages when scaffold sets a limit", () => {
    const thread = Array.from({ length: 12 }, (_, i) => userMessage(`Turn ${i + 1}`, `u${i}`));
    const composed = composeCounted({
      scaffold: fixtureScaffold({ contextMessageLimit: 10, summaryTokens: 600 }),
      threadMessages: thread,
      draftText: "",
      modelId: "openai/gpt-6-sol",
    });

    expect(composed.packedMessageCount).toBe(10);
    expect(composed.totalThreadMessages).toBe(12);
    expect(composed.includesRollingSummary).toBe(true);
  });

  test("scaffold JSON is numbers-only besides activeToolNames, marker id, and nested lastTurn", () => {
    const scaffold = fixtureScaffold({
      memoriesInjected: 2,
      lastTurn: { inputTokens: 12_400, memoryTokens: 2_140, memoriesInjected: 8 },
      activeToolNames: ["web_search", "search_memories"],
      lastSummarizedMessageId: "msg-boundary",
    });
    const serialized = JSON.parse(JSON.stringify(scaffold)) as Record<string, unknown>;
    const allowedStringKeys = new Set(["source", "lastSummarizedMessageId"]);

    for (const [key, value] of Object.entries(serialized)) {
      if (key === "activeToolNames") {
        expect(Array.isArray(value)).toBe(true);
        for (const name of value as unknown[]) {
          expect(typeof name).toBe("string");
        }
        continue;
      }

      if (key === "lastTurn") {
        expect(value && typeof value === "object").toBe(true);
        for (const nested of Object.values(value as Record<string, unknown>)) {
          expect(typeof nested).toBe("number");
        }
        continue;
      }

      if (allowedStringKeys.has(key)) {
        expect(typeof value === "string" || value === null).toBe(true);
        continue;
      }

      expect(typeof value === "number" || value === undefined || value === null).toBe(true);
    }
  });

  test("compose keeps lastTurn from the scaffold", () => {
    const lastTurn = { inputTokens: 9_001, memoryTokens: 640, memoriesInjected: 4 };
    const composed = composeCounted({
      scaffold: fixtureScaffold({ lastTurn, memoryTokens: 900, memoriesInjected: 0 }),
      threadMessages: [userMessage("hi")],
      draftText: "next",
      modelId: "openai/gpt-6-sol",
    });

    expect(composed.lastTurn).toEqual(lastTurn);
  });

  test("Arcadia compose packs the same window as the send path", () => {
    // ~8k tokens each, so the 50k window keeps only the newest turns.
    const thread = Array.from({ length: 9 }, (_, i) =>
      userMessage(`${"word ".repeat(8_000)} ${i}`, `long-${i}`)
    );
    const expected = selectArcadiaContextMessages(thread, {
      countTokens: messageTextTokenCountSync,
    }).contextMessages;

    const composed = composeCounted({
      scaffold: fixtureScaffold({}),
      threadMessages: thread,
      draftText: "",
      modelId: "openai/gpt-6-sol",
      experience: "arcadia",
    });

    expect(expected.length).toBeLessThan(thread.length);
    expect(composed.packedMessageCount).toBe(expected.length);
    expect(composed.segments.find((s) => s.id === "messages")?.tokens).toBe(
      sumMessagesTokens(expected, messageTextTokenCountSync)
    );
  });

  test("Arcadia HUD compose honors the server sticky compact marker without client clocks", () => {
    // Unstamped client messages (useChat) — boundary comes only from the scaffold marker.
    const thread = Array.from({ length: 12 }, (_, i) =>
      userMessage(`Turn ${i} with body`, `m${i}`)
    );
    const markerId = "m3";
    const expected = selectArcadiaContextMessages(thread, {
      countTokens: messageTextTokenCountSync,
      idleCompact: true,
      idlePreGapLastMs: null,
      idleAllowPreGapTail: false,
      summarizedThroughMessageId: markerId,
    }).contextMessages;
    const expectedIds = expected.map((message) => message.id);

    const composed = composeCounted({
      scaffold: fixtureScaffold({
        contextMessageLimit: undefined,
        lastSummarizedMessageId: markerId,
        summaryTokens: 600,
      }),
      threadMessages: thread,
      draftText: "",
      modelId: "openai/gpt-6-sol",
      experience: "arcadia",
    });

    expect(expectedIds).not.toContain("m0");
    expect(expectedIds).not.toContain("m3");
    expect(composed.packedMessageCount).toBe(expected.length);
    expect(composed.lastSummarizedMessageId).toBe(markerId);
    expect(composed.segments.find((s) => s.id === "messages")?.tokens).toBe(
      sumMessagesTokens(expected, messageTextTokenCountSync)
    );
  });

  test("Arcadia HUD keeps a short loaded page when the compact marker is on an older page", () => {
    // Pages load newest-first, so a marker that is not loaded is older than every loaded turn.
    const hourMs = 60 * 60 * 1000;
    const stampedPage = (offsetMs: number): StampedUIMessage[] =>
      Array.from({ length: 4 }, (_, i) => ({
        ...userMessage(`Recent turn ${i}`, `p${i}`),
        serverCreatedAtMs: Date.now() - offsetMs + i * 1_000,
      }));
    const compose = (threadMessages: UIMessage[]) =>
      composeCounted({
        scaffold: fixtureScaffold({
          contextMessageLimit: undefined,
          lastSummarizedMessageId: "not-loaded",
          summaryTokens: 600,
        }),
        threadMessages,
        draftText: "",
        modelId: "openai/gpt-6-sol",
        experience: "arcadia",
      });

    // Away for more than 10 hours: the open idle gap follows the newest loaded turn.
    const idlePage = stampedPage(11 * hourMs);
    const expected = selectArcadiaContextMessages(idlePage, {
      countTokens: messageTextTokenCountSync,
      ...arcadiaIdleCompactOptions({ messages: idlePage, nowMs: Date.now() }),
      idleAllowPreGapTail: true,
    }).contextMessages;
    const idleComposed = compose(idlePage);

    expect(expected.length).toBeGreaterThan(0);
    expect(idleComposed.packedMessageCount).toBe(expected.length);
    expect(idleComposed.segments.find((s) => s.id === "messages")?.tokens).toBe(
      sumMessagesTokens(expected, messageTextTokenCountSync)
    );

    // No idle gap: every loaded turn is newer than the marker and stays in the window.
    expect(compose(stampedPage(hourMs)).packedMessageCount).toBe(4);
  });

  test("Arcadia compose reads only new messages' text on the next chunk", () => {
    const reads = new Map<string, number>();
    const countedMessage = (id: string, text: string): UIMessage => ({
      id,
      role: "user",
      parts: [
        {
          type: "text",
          get text() {
            reads.set(id, (reads.get(id) ?? 0) + 1);

            return text;
          },
        },
      ],
    });
    const thread = Array.from({ length: 30 }, (_, i) => countedMessage(`m${i}`, `Turn ${i}`));
    const compose = (threadMessages: UIMessage[]) =>
      composeCounted({
        scaffold: fixtureScaffold({}),
        threadMessages,
        draftText: "",
        modelId: "openai/gpt-6-sol",
        experience: "arcadia",
      });

    compose(thread);
    const afterFirst = new Map(reads);

    // A streamed chunk: the same message objects plus one new one.
    compose([...thread, countedMessage("reply", "Partial reply")]);

    for (const message of thread) {
      expect(reads.get(message.id)).toBe(afterFirst.get(message.id));
    }
    expect(reads.get("reply")).toBe(1);
  });
});

describe("countContextMessages", () => {
  test("counts text, then packed tool parts, and leaves compose nothing to tokenize", async () => {
    const reads = new Map<string, number>();
    const thread = Array.from({ length: 6 }, (_, i) => readCountedMessage(`m${i}`, reads));
    const batches: number[] = [];

    await countContextMessages({ threadMessages: thread, experience: "arcadia" }, async (texts) => {
      batches.push(texts.length);

      return texts.map(estimateTokenCountSync);
    });

    expect(batches).toEqual([thread.length, thread.length]);
    expect(thread.map((message) => reads.get(message.id))).toEqual(thread.map(() => 1));

    const composed = composeContextBudget({
      scaffold: fixtureScaffold(),
      threadMessages: thread,
      draftText: "next question",
      draftTokens: 4,
      modelId: "openai/gpt-6-sol",
      experience: "arcadia",
    });

    expect(thread.map((message) => reads.get(message.id))).toEqual(thread.map(() => 1));
    expect(composed.segments.find((s) => s.id === "messages")?.tokens).toBe(
      sumMessagesTokens(thread, messageTextTokenCountSync)
    );
    expect(composed.segments.find((s) => s.id === "draft")?.tokens).toBe(4);
  });

  test("counts each message object once, so the next message change counts only the new one", async () => {
    const thread = Array.from({ length: 5 }, (_, i) => userMessage(`Turn ${i}`, `t${i}`));
    const counted: string[] = [];
    const counter = async (texts: string[]) => {
      counted.push(...texts);

      return texts.map(estimateTokenCountSync);
    };

    await countContextMessages({ threadMessages: thread, experience: "arcadia" }, counter);
    counted.length = 0;

    const reply = userMessage("A new reply", "reply");

    await countContextMessages(
      { threadMessages: [...thread, reply], experience: "arcadia" },
      counter
    );

    expect(counted).toEqual(["user: A new reply", ""]);
  });

  test("a message limit counts only the packed tail", () => {
    const reads = new Map<string, number>();
    const thread = Array.from({ length: 8 }, (_, i) => readCountedMessage(`n${i}`, reads));

    countContextMessagesSync(
      { threadMessages: thread, contextMessageLimit: 3 },
      estimateTokenCountSync
    );

    expect([...reads.keys()]).toEqual(["n5", "n6", "n7"]);
  });

  test("stops between phases once aborted", async () => {
    const thread = Array.from({ length: 4 }, (_, i) => userMessage(`Turn ${i}`, `s${i}`));
    const controller = new AbortController();
    let batches = 0;

    await countContextMessages(
      { threadMessages: thread, experience: "arcadia" },
      async (texts) => {
        batches++;
        controller.abort();

        return texts.map(estimateTokenCountSync);
      },
      controller.signal
    );

    expect(batches).toBe(1);
  });

  test("compose approximates a message it hasn't counted", () => {
    const message = userMessage("Never counted before", "uncounted");
    const composed = composeContextBudget({
      scaffold: fixtureScaffold(),
      threadMessages: [message],
      draftText: "a draft",
      modelId: "openai/gpt-6-sol",
    });

    expect(composed.segments.find((s) => s.id === "messages")?.tokens).toBe(
      Math.ceil("user: Never counted before".length / 4)
    );
    expect(composed.segments.find((s) => s.id === "draft")?.tokens).toBe(
      approximateDraftTokens("a draft")
    );
  });
});

describe("scaffoldFromStreamBudget", () => {
  test("round-trips segment tokens from a finalized budget", () => {
    const budget = finalizeContextBudget({
      modelId: "openai/gpt-6-sol",
      resolvedModelId: "openai/gpt-6-sol",
      segments: [
        { id: "system", label: "System prompt", tokens: 3_400, color: "x" },
        { id: "tools", label: "Tools", tokens: 1_200, color: "x" },
        { id: "summary", label: "Summary", tokens: 100, color: "x" },
        { id: "memory", label: "Memory", tokens: 900, color: "x" },
        { id: "messages", label: "Messages", tokens: 50, color: "x" },
      ],
      contextMessageLimit: 10,
      packedMessageCount: 2,
      totalThreadMessages: 2,
      includesRollingSummary: false,
      activeToolNames: ["manage_tasks"],
      memoriesInjected: 1,
      lastTurn: {
        inputTokens: 5_650,
        memoryTokens: 900,
        memoriesInjected: 3,
      },
      source: "server",
    });

    const scaffold = scaffoldFromStreamBudget(budget);

    expect(scaffold).toEqual({
      systemTokens: 3_400,
      toolsTokens: 1_200,
      summaryTokens: 100,
      memoryTokens: 900,
      memoriesInjected: 1,
      lastTurn: {
        inputTokens: 5_650,
        memoryTokens: 900,
        memoriesInjected: 3,
      },
      activeToolNames: ["manage_tasks"],
      contextMessageLimit: 10,
      source: "server",
    });

    const recomposed = composeCounted({
      scaffold,
      threadMessages: [userMessage("hi")],
      draftText: "draft",
      modelId: "openai/gpt-6-sol",
    });

    expect(recomposed.segments.find((s) => s.id === "system")?.tokens).toBe(3_400);
    expect(recomposed.segments.find((s) => s.id === "memory")?.tokens).toBe(900);
    expect(recomposed.lastTurn).toEqual({
      inputTokens: 5_650,
      memoryTokens: 900,
      memoriesInjected: 3,
    });
  });
});

describe("estimateTokenCountSync", () => {
  test("the lite o200k tokenizer counts exactly like the full gpt-5 encoding", () => {
    const full = encodingForModel("gpt-5");
    const samples = [
      "user: Counting tokens with the shared o200k encoder.",
      "const square = (a: number) => a ** 2; // 🚀 ✨",
      "日本語のテキストと한국어 그리고 العربية",
      "  spaced\n\n\ttabs  ",
      // One unbroken run is a single BPE piece, and js-tiktoken merges it in quadratic time: 5,000
      // characters took 3.8s per encoder on the Pi (this test ran 8s). 1,000 still covers it.
      "a".repeat(1_000),
    ];

    for (const sample of samples) {
      expect(estimateTokenCountSync(sample)).toBe(full.encode(sample.trim()).length);
    }
  });

  test("text with a special token is approximated, as before", () => {
    const sample = "<|endoftext|> is a special token";

    expect(() => encodingForModel("gpt-5").encode(sample)).toThrow();
    expect(estimateTokenCountSync(sample)).toBe(Math.ceil(sample.length / 4));
  });
});

describe("estimateDraftTokens", () => {
  test("an empty or whitespace-only draft adds nothing", () => {
    expect(estimateDraftTokens("")).toBe(0);
    expect(estimateDraftTokens("   \n\t ")).toBe(0);
  });

  test("counts the draft as a user turn, ignoring surrounding whitespace", () => {
    expect(estimateDraftTokens("  What is next?  ")).toBe(
      estimateTokenCountSync("user: What is next?")
    );
  });

  test("agrees with the draft segment both budget paths report", () => {
    const draftText = "Summarize the thread so far, then list open questions.";
    const composed = composeCounted({
      scaffold: fixtureScaffold(),
      threadMessages: [userMessage("Hello there")],
      draftText,
      modelId: "openai/gpt-6-sol",
    });
    const computed = computeContextBudget({
      countTokens: estimateTokenCountSync,
      modelId: "openai/gpt-6-sol",
      threadMessages: [userMessage("Hello there")],
      draftText,
    });

    expect(composed.segments.find((s) => s.id === "draft")?.tokens).toBe(
      estimateDraftTokens(draftText)
    );
    expect(computed.segments.find((s) => s.id === "draft")?.tokens).toBe(
      estimateDraftTokens(draftText)
    );
  });
});

describe("context budget derivations", () => {
  test("returns null coverage for empty threads", () => {
    const budget = computeNewThreadDefaultBudget({
      modelId: "openai/gpt-6-sol",
      memoryEnabled: false,
      webSearchEnabled: false,
      messageSearchEnabled: false,
    });

    expect(getThreadContextCoverage(budget)).toBeNull();
  });

  test("computes partial thread coverage when the window is smaller than the thread", () => {
    const thread = Array.from({ length: 12 }, (_, i) => userMessage(`Turn ${i + 1}`, `u${i}`));
    const budget = computeContextBudget({
      countTokens: estimateTokenCountSync,
      modelId: "openai/gpt-6-sol",
      threadMessages: thread,
      draftText: "",
      contextMessageLimit: 10,
      memoryEnabled: false,
      webSearchEnabled: false,
      messageSearchEnabled: false,
    });

    expect(getThreadContextCoverage(budget)).toEqual({
      ratio: 10 / 12,
      percent: 83,
    });
  });

  test("computes headroom and composition from packed segments", () => {
    const budget = computeContextBudget({
      countTokens: estimateTokenCountSync,
      modelId: "openai/gpt-6-sol",
      threadMessages: [userMessage("Hello"), assistantWithToolOutput()],
      draftText: "Next question",
      memoryEnabled: false,
      webSearchEnabled: false,
      messageSearchEnabled: false,
    });

    expect(getContextHeadroomTurns(budget)).toBeGreaterThan(0);

    const composition = getContextComposition(budget);

    expect(composition).not.toBeNull();
    expect(composition!.conversationPercent).toBeGreaterThan(0);
    expect(composition!.scaffoldingPercent).toBeGreaterThan(0);
    expect(composition!.conversationPercent + composition!.scaffoldingPercent).toBe(100);
  });
});

describe("resolveChatModelId", () => {
  test("passes explicit model ids through unchanged", () => {
    expect(resolveChatModelId({ modelId: "openai/gpt-6-sol" })).toBe("openai/gpt-6-sol");
  });

  test("resolves Auto to Sonnet by default", () => {
    expect(resolveChatModelId({ modelId: AUTO_CHAT_MODEL_ID })).toBe(AUTO_RESOLVED_SONNET_MODEL_ID);
  });

  test("resolves Delphi Auto from draft complexity", () => {
    const resolved = resolveChatModelId({
      modelId: AUTO_CHAT_MODEL_ID,
      experience: "delphi",
      draftText: "Please analyze the trade-offs step by step in detail.",
      zeroDataRetention: true,
    });

    expect(resolved).not.toBe(AUTO_CHAT_MODEL_ID);
    expect(resolved).not.toBe(AUTO_RESOLVED_SONNET_MODEL_ID);
  });
});

describe("last-turn helpers", () => {
  test("withLastTurnSnapshot copies next-submit totals when lastTurn is missing", () => {
    const budget = finalizeContextBudget({
      modelId: "openai/gpt-6-sol",
      segments: [
        { id: "system", label: "System prompt", tokens: 100, color: "x" },
        { id: "memory", label: "Memory", tokens: 40, color: "x" },
      ],
      contextMessageLimit: 10,
      packedMessageCount: 0,
      totalThreadMessages: 0,
      includesRollingSummary: false,
      memoriesInjected: 2,
      source: "server",
    });

    expect(budget.lastTurn).toBeUndefined();
    expect(withLastTurnSnapshot(budget).lastTurn).toEqual({
      inputTokens: 140,
      memoryTokens: 40,
      memoriesInjected: 2,
    });
  });

  test("mergePreservedLastTurn keeps the previous snapshot when incoming omits it", () => {
    const previous = { lastTurn: { inputTokens: 9, memoryTokens: 3, memoriesInjected: 1 } };
    const incoming = { memoryTokens: 900 };

    expect(mergePreservedLastTurn(incoming, previous).lastTurn).toEqual(previous.lastTurn);
    expect(mergePreservedLastTurn({ lastTurn: { inputTokens: 1, memoryTokens: 1, memoriesInjected: 0 } }, previous).lastTurn?.inputTokens).toBe(1);
  });

  test("getLatestContextBudgetFromMessages hydrates the newest data-context-budget part", () => {
    const older = finalizeContextBudget({
      modelId: "openai/gpt-6-sol",
      segments: [{ id: "system", label: "System prompt", tokens: 10, color: "x" }],
      contextMessageLimit: 10,
      packedMessageCount: 1,
      totalThreadMessages: 1,
      includesRollingSummary: false,
      memoriesInjected: 1,
      lastTurn: { inputTokens: 10, memoryTokens: 0, memoriesInjected: 1 },
      source: "server",
    });
    const newer = finalizeContextBudget({
      modelId: "openai/gpt-6-sol",
      segments: [
        { id: "system", label: "System prompt", tokens: 20, color: "x" },
        { id: "memory", label: "Memory", tokens: 50, color: "x" },
      ],
      contextMessageLimit: 10,
      packedMessageCount: 2,
      totalThreadMessages: 2,
      includesRollingSummary: false,
      memoriesInjected: 5,
      source: "server",
    });

    const found = getLatestContextBudgetFromMessages([
      {
        id: "a1",
        role: "assistant",
        parts: [{ type: "data-context-budget", data: older }],
      },
      {
        id: "a2",
        role: "assistant",
        parts: [
          { type: "text", text: "ok" },
          { type: "data-context-budget", data: newer },
        ],
      },
    ]);

    expect(found?.lastTurn).toEqual({
      inputTokens: 70,
      memoryTokens: 50,
      memoriesInjected: 5,
    });
  });

  test("formatMemoryPackLabel names the count and token pack", () => {
    expect(formatMemoryPackLabel({ count: 1, tokens: 400 })).toBe("1 memory · 400 tok");
    expect(formatMemoryPackLabel({ count: 8, tokens: 12_400 })).toBe("8 memories · 12k tok");
  });
});
