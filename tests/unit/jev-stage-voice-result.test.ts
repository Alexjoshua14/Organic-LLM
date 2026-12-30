import { describe, expect, test } from "bun:test";

import {
  emptyJevStageBundle,
  type JevStageBundle,
  type JevStageTurnInsight,
} from "@/lib/jev-stage/schema";
import {
  jevPromptState,
  jevRoutingHints,
  previousToolResults,
} from "@/lib/jev-stage/memory-boundary";
import { jevVoiceToolResult } from "@/lib/jev-stage/voice-result";

const REQUEST = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const AGENT = "33333333-3333-4333-8333-333333333333";
const AT = "2026-12-09T12:00:00.000Z";

function insight(extra: Partial<JevStageTurnInsight> = {}): JevStageTurnInsight {
  const candidate = { kind: "respond" as const, confidence: 1, reason: "Test", args: {} };

  return {
    turnId: REQUEST,
    at: AT,
    userMessage: "Walk me through it",
    selected: candidate,
    candidates: [candidate],
    fellBack: false,
    fallbackReason: null,
    routerMs: 0,
    outcome: "ok",
    outcomeDetail: null,
    calls: [],
    totals: { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, costUsd: 0, latencyMs: 0 },
    perModelSpendUsd: {},
    eval: { signal: null, note: null },
    ...extra,
  } as JevStageTurnInsight;
}

function bundleWith(edit: (bundle: JevStageBundle) => void): JevStageBundle {
  const bundle = emptyJevStageBundle();

  edit(bundle);

  return bundle;
}

const result = (bundle: JevStageBundle) =>
  jevVoiceToolResult({ bundle, requestId: REQUEST, approvalPending: false });

describe("jevVoiceToolResult", () => {
  test("hands the voice the unclipped answer and the model's own brief", () => {
    const bundle = bundleWith((b) => {
      b.stage.messages = [
        { id: REQUEST, role: "user", text: "Walk me through it" },
        {
          id: OTHER,
          role: "assistant",
          text: "It starts at the router. I’ve put the rest on Stage.",
        },
      ];
      b.stage.design = {
        id: REQUEST,
        status: "working",
        phase: "queued",
        startedAt: AT,
        brief: "Router",
      };
      b.insights = [
        insight({
          voiceSource: {
            answer: "It starts at the router. Then Respond streams. Then the designer lays it out.",
            stageBrief: "Router → Respond → designer",
          },
        }),
      ];
    });

    expect(result(bundle)).toEqual({
      ok: true,
      // The stored line claims the rest is on Stage; the design is only queued, so the voice
      // never gets that claim.
      reply: "It starts at the router.",
      answer: "It starts at the router. Then Respond streams. Then the designer lays it out.",
      stageDetail: "Router → Respond → designer",
      approvalPending: false,
      designStatus: "queued",
    });
  });

  test("leaves out an answer that only repeats the reply", () => {
    const bundle = bundleWith((b) => {
      b.stage.messages = [
        { id: REQUEST, role: "user", text: "Hi" },
        { id: OTHER, role: "assistant", text: "Hey." },
      ];
      b.insights = [insight({ voiceSource: { answer: "Hey.", stageBrief: null } })];
    });

    expect(result(bundle)).toEqual({
      ok: true,
      reply: "Hey.",
      approvalPending: false,
      designStatus: null,
    });
  });

  test("reports this request's design, not another turn's failed job", () => {
    const bundle = bundleWith((b) => {
      b.stage.design = { id: OTHER, status: "failed", startedAt: AT, brief: "Old" };
      b.stage.pendingDesigns = [{ id: REQUEST, brief: "New" }];
    });

    expect(result(bundle).designStatus).toBe("queued");
    expect(result(bundle).reply).toBe("I'm putting that on the Stage now.");
    expect(
      result(
        bundleWith((b) => {
          b.stage.design = { id: OTHER, status: "failed", startedAt: AT, brief: "Old" };
        })
      ).designStatus
    ).toBeNull();
  });

  test("a design being canceled reports no status", () => {
    const bundle = bundleWith((b) => {
      b.stage.design = { id: REQUEST, status: "canceling", startedAt: AT, brief: "Router" };
    });

    expect(result(bundle).designStatus).toBeNull();
  });

  test("keeps the Stage line when there is no answer to narrate instead", () => {
    const bundle = bundleWith((b) => {
      b.stage.messages = [
        { id: REQUEST, role: "user", text: "Walk me through it" },
        {
          id: OTHER,
          role: "assistant",
          text: "It starts at the router. I’ve put the rest on Stage.",
        },
      ];
    });

    expect(result(bundle).reply).toBe("It starts at the router. I’ve put the rest on Stage.");
  });

  test("names a view switch without ids", () => {
    const overview = bundleWith((b) => {
      b.stage.viewCommand = { id: REQUEST, target: { kind: "overview", id: null } };
    });
    const piece = bundleWith((b) => {
      b.stage.viewCommand = { id: REQUEST, target: { kind: "piece", id: AGENT } };
    });

    expect(result(overview).reply).toBe("I switched the Stage to the overview.");
    expect(result(piece).reply).toBe("I opened that on the Stage.");
    expect(result(piece).reply).not.toContain(AGENT);
  });

  test("speaks specialists by name, and counts any it cannot name", () => {
    const bundle = bundleWith((b) => {
      b.stage.subagents = [
        {
          id: AGENT,
          name: "Mira",
          goal: "List projects",
          status: "working",
          startedAt: AT,
          result: null,
          memory: false,
          webSearch: false,
        },
      ];
      b.insights = [insight({ specialistIds: [AGENT, OTHER] })];
    });

    expect(result(bundle).specialists).toEqual(["Mira", "1 more specialist"]);
    expect(result(bundle).reply).toBe("I've asked Mira and 1 more specialist to work on it.");
  });

  test("an empty turn says so instead of claiming the Stage is up to date", () => {
    expect(result(emptyJevStageBundle()).reply).toBe("Jev finished without a reply.");
  });
});

test("legacy tool outputs cannot return via a prior lookup, a prompt, or a repeated voice request", () => {
  const bundle = emptyJevStageBundle();
  const toolTrace = (name: string, output: string) => ({
    kind: "hop.tool" as const,
    t: 1,
    hopId: "hop",
    tool: { name, output, args: "{}", result: null, ms: 1, ok: true, effect: null },
  });
  const old = insight({
    specialistIds: [AGENT],
    trace: [
      toolTrace("search_memories", "private result"),
      toolTrace("update_summary", "private summary"),
    ],
    voiceSource: { answer: "private answer", stageBrief: "private brief" },
  });
  const next = insight({
    turnId: OTHER,
    trace: [
      toolTrace("read_jev_stage", "private canvas"),
      toolTrace("web_search", "current public result"),
    ],
  });

  bundle.insights = [old, next];
  expect(
    jevRoutingHints(bundle.insights, [
      { turnId: REQUEST, goal: "private goal" },
      { turnId: AGENT, goal: "private task" },
      { turnId: OTHER, goal: "ordinary work" },
    ])
  ).toEqual({ includeViewHints: false, activeWorkers: [{ turnId: OTHER, goal: "ordinary work" }] });
  bundle.stage.messages = [
    { id: REQUEST, role: "user", text: "private query" },
    { id: crypto.randomUUID(), role: "assistant", text: "private answer" },
    { id: OTHER, role: "user", text: "ordinary question" },
    { id: crypto.randomUUID(), role: "assistant", text: "ordinary reply" },
  ];
  bundle.stage.summary = "private summary";
  expect(previousToolResults(bundle.insights)).toEqual([
    { tool: "web_search", result: "current public result" },
  ]);
  const prompt = JSON.stringify(jevPromptState(bundle.stage, bundle.insights));
  expect(prompt).not.toContain("private");
  expect(prompt).toContain("ordinary reply");
  expect(bundle.stage.messages).toHaveLength(4);
  const replay = jevVoiceToolResult({ bundle, requestId: REQUEST, approvalPending: false });

  expect(JSON.stringify(replay)).not.toContain("private");
  expect(replay.reply).toContain("unavailable");
});
