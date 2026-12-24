import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { tool, type ToolSet } from "ai";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { z } from "zod";

import {
  emptyJevStageBundle,
  type JevStageBundle,
  type JevStageStreamEvent,
} from "@/lib/jev-stage/schema";

// Runs the real turn engine and Respond hop. Only the model, app tools, storage and gates are fake.
const store = { ...(await import("@/lib/jev-stage/store")) };
const steering = { ...(await import("@/lib/jev-stage/steering")) };
const router = { ...(await import("@/lib/jev-stage/router")) };
const appToolsModule = { ...(await import("@/lib/jev-stage/app-tools")) };
const approvals = { ...(await import("@/lib/jev-stage/approvals")) };
const hooks = { ...(await import("@/lib/plans/llm-budget-hooks")) };
const budget = { ...(await import("@/lib/api/plan-budget-gate")) };
const limiter = { ...(await import("@/lib/rate-limit/llm")) };

const usage = {
  inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 1, text: 1, reasoning: 0 },
};

type Part = { tool: string; input: unknown } | { text: string } | { error: string };

let bundle: JevStageBundle;
let finished: Set<string>;
let model: MockLanguageModelV4;
let appTools: ToolSet;
let saved: unknown[];

/** One entry per model step; an empty step finishes without any text. */
function script(...steps: Part[][]) {
  let index = 0;

  model = new MockLanguageModelV4({
    doStream: async () => {
      const parts = steps[index++] ?? [];
      const calls = parts.some((part) => "tool" in part);

      return {
        stream: convertArrayToReadableStream([
          ...parts.flatMap((part, at) => {
            if ("tool" in part)
              return [
                {
                  type: "tool-call" as const,
                  toolCallId: `call-${index}-${at}`,
                  toolName: part.tool,
                  input: JSON.stringify(part.input),
                },
              ];
            if ("error" in part) return [{ type: "error" as const, error: new Error(part.error) }];

            return [
              { type: "text-start" as const, id: "text" },
              { type: "text-delta" as const, id: "text", delta: part.text },
              { type: "text-end" as const, id: "text" },
            ];
          }),
          {
            type: "finish" as const,
            finishReason: calls
              ? { unified: "tool-calls" as const, raw: undefined }
              : { unified: "stop" as const, raw: undefined },
            usage,
          },
        ]),
      };
    },
  });
}

mock.module("@/lib/jev-stage/store", () => ({
  ...store,
  beginJevStageRequest: async () => 1,
  endJevStageRequest: async () => undefined,
  finishJevStageRequest: async (
    _owner: string,
    id: string,
    _lease: string,
    _admittedUntil: number,
    next: JevStageBundle
  ) => {
    // A JSON round trip, as storage does.
    bundle = JSON.parse(JSON.stringify(next)) as JevStageBundle;
    finished.add(id);
  },
  hasJevStageRequest: async (_owner: string, id: string) => finished.has(id),
  readJevStage: async () => bundle,
  releaseJevStageLease: async () => undefined,
  waitForJevStageLease: async () => "lease",
}));
mock.module("@/lib/jev-stage/steering", () => ({
  ...steering,
  jevStageWorkers: async () => [],
  withJevStageSteering: (_owner: string, _turn: string, _goal: string, run: () => unknown) => run(),
}));
mock.module("@/lib/jev-stage/router", () => ({
  ...router,
  routeJevStage: async () => {
    const selected = { kind: "respond", confidence: 1, reason: "Test route", args: {} };

    return {
      route: { candidates: [selected] },
      selected,
      ranked: [selected],
      fellBack: false,
      fallbackReason: null,
      routerMs: 0,
      source: "jev",
      choice: "respond",
      usage: { inputTokens: 0, outputTokens: 0 },
      costUsd: 0,
      request: { state: {}, questions: {} },
    };
  },
}));
mock.module("@/lib/jev-stage/app-tools", () => ({
  ...appToolsModule,
  createJevAppTools: async () => appTools,
}));
mock.module("@/lib/jev-stage/approvals", () => ({
  ...approvals,
  saveJevApproval: async (_owner: string, approval: unknown) => void saved.push(approval),
  listJevApprovals: async () => [],
}));
mock.module("@/lib/plans/llm-budget-hooks", () => ({
  ...hooks,
  createLlmBudgetHooks: () => ({
    prepareStep: async () => ({ model }),
    onStepFinish: async () => undefined,
  }),
}));
mock.module("@/lib/api/plan-budget-gate", () => ({
  ...budget,
  requirePlanBudget: async () => null,
}));
mock.module("@/lib/rate-limit/llm", () => ({
  ...limiter,
  checkLlmMessageLimit: async () => ({ success: true }),
}));

const { runJevStageTurn } = await import("@/lib/jev-stage/turn");

afterAll(() => {
  mock.module("@/lib/jev-stage/store", () => store);
  mock.module("@/lib/jev-stage/steering", () => steering);
  mock.module("@/lib/jev-stage/router", () => router);
  mock.module("@/lib/jev-stage/app-tools", () => appToolsModule);
  mock.module("@/lib/jev-stage/approvals", () => approvals);
  mock.module("@/lib/plans/llm-budget-hooks", () => hooks);
  mock.module("@/lib/api/plan-budget-gate", () => budget);
  mock.module("@/lib/rate-limit/llm", () => limiter);
});

const PAGE = "11111111-1111-4111-8111-111111111111";
const createPage = mock(async (): Promise<unknown> => ({ ok: true, pageId: PAGE, path: "/p" }));
const saveIssue = mock(async (): Promise<unknown> => ({ id: "ATLAS-4", title: "Map cabinet" }));
const readPage = mock(async (): Promise<unknown> => ({ ok: true, title: "Garden", sections: [] }));

const CREATE = "Create a Strata page called Garden notes.";
const createCall = { tool: "create_strata_page", input: { title: "Garden notes" } };
const FILE = "Create an Ergon ticket called Map cabinet.";
const fileCall = { tool: "ergon_save_issue", input: { title: "Map cabinet" } };

beforeEach(() => {
  bundle = emptyJevStageBundle();
  finished = new Set();
  saved = [];
  createPage.mockReset().mockResolvedValue({ ok: true, pageId: PAGE, path: "/p" });
  saveIssue.mockReset().mockResolvedValue({ id: "ATLAS-4", title: "Map cabinet" });
  readPage.mockReset().mockResolvedValue({ ok: true, title: "Garden", sections: [] });
  appTools = {
    create_strata_page: tool({
      inputSchema: z.object({ title: z.string() }),
      execute: () => createPage(),
    }),
    ergon_save_issue: tool({
      inputSchema: z.object({ title: z.string() }),
      execute: () => saveIssue(),
    }),
    read_strata_page: tool({
      inputSchema: z.object({ pageId: z.string() }),
      execute: () => readPage(),
    }),
  };
});

async function runTurn(message: string, options: { requestId?: string; voiceTurn?: boolean } = {}) {
  const events: JevStageStreamEvent[] = [];
  const requestId = options.requestId ?? crypto.randomUUID();
  const result = await runJevStageTurn({
    ownerId: "turn-owner",
    clerkUserId: "turn-clerk",
    requestId,
    message,
    voiceTurn: options.voiceTurn,
    emit: (event) => events.push(event),
  });

  return { result, events, requestId, insight: result.insights.at(-1)! };
}

describe("a Respond turn whose only output is an app write", () => {
  test("a confirmed write completes the turn without a reply or a retry message", async () => {
    script([createCall], []);
    const { result, events, insight } = await runTurn(CREATE);

    expect(createPage).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result.stage.messages)).not.toMatch(/try again|once more/i);
    expect(result.stage.messages.map((message) => message.role)).toEqual(["user"]);
    expect(insight).toMatchObject({ outcome: "ok", outcomeDetail: null, fellBack: false });
    expect(events.some((event) => event.type === "delta" || event.type === "error")).toBe(false);
    expect(events.at(-1)?.type).toBe("done");
  });
});
