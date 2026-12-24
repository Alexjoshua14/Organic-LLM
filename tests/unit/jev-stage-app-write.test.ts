import { afterAll, beforeEach, describe, expect, mock, test } from "bun:test";
import { tool, type ToolSet } from "ai";
import { convertArrayToReadableStream, MockLanguageModelV4 } from "ai/test";
import { z } from "zod";

import { appWriteStatus, JEV_APP_WRITE_UNCONFIRMED } from "@/lib/jev-stage/app-write";
import {
  emptyJevStageBundle,
  JevStageTurnInsightSchema,
  type JevStageBundle,
  type JevStageStreamEvent,
} from "@/lib/jev-stage/schema";
import { jevVoiceToolResult } from "@/lib/jev-stage/voice-result";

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

  test("a repeated request replays the stored success and never writes again", async () => {
    script([createCall], []);
    const first = await runTurn(CREATE, { voiceTurn: true });

    script([createCall], []);
    const again = await runTurn(CREATE, { requestId: first.requestId, voiceTurn: true });

    expect(createPage).toHaveBeenCalledTimes(1);
    expect(again.events.at(-1)).toMatchObject({
      type: "done",
      insight: { outcome: "ok", confirmedAppWrite: "create_strata_page" },
    });
    expect(again.events.some((event) => event.type === "error")).toBe(false);
    for (const turn of [first, again])
      expect(
        jevVoiceToolResult({
          bundle: turn.result,
          requestId: first.requestId,
          approvalPending: false,
        }).reply
      ).toBe("I created that Strata page.");
  });

  test("the stored record parses, and so does one from before the field existed", async () => {
    script([createCall], []);
    const { insight } = await runTurn(CREATE);
    const { confirmedAppWrite, ...older } = insight;

    expect(JevStageTurnInsightSchema.parse(insight).confirmedAppWrite).toBe("create_strata_page");
    expect(confirmedAppWrite).toBe("create_strata_page");
    expect(JevStageTurnInsightSchema.safeParse(older).success).toBe(true);
  });

  test("a model failure after the write landed still counts the write", async () => {
    script([createCall], [{ error: "provider dropped" }]);
    const { result, insight } = await runTurn(CREATE);

    expect(createPage).toHaveBeenCalledTimes(1);
    expect(insight).toMatchObject({ outcome: "ok", confirmedAppWrite: "create_strata_page" });
    expect(result.stage.messages.map((message) => message.role)).toEqual(["user"]);
  });

  test("a reply after the write is kept as before", async () => {
    script([createCall], [{ text: "Garden notes is ready." }]);
    const { result, insight } = await runTurn(CREATE);

    expect(result.stage.messages.at(-1)?.text).toBe("Garden notes is ready.");
    expect(insight.outcome).toBe("ok");
  });

  const unconfirmed: [string, () => void, string, Part][] = [
    [
      "a failed write",
      () => createPage.mockResolvedValue({ ok: false, error: "No access." }),
      CREATE,
      createCall,
    ],
    [
      "a write that throws, possibly after saving",
      () => createPage.mockRejectedValue(new Error("sections insert failed")),
      CREATE,
      createCall,
    ],
    [
      "an Ergon error, which has no ok flag",
      () => saveIssue.mockResolvedValue({ error: "Ergon did not confirm the request." }),
      FILE,
      fileCall,
    ],
    ["an empty Ergon result", () => saveIssue.mockResolvedValue({}), FILE, fileCall],
    [
      "an Ergon result in plain text",
      () => saveIssue.mockResolvedValue({ output: "Accepted" }),
      FILE,
      fileCall,
    ],
  ];

  test.each(unconfirmed)("%s fails the turn without inviting a blind retry", async (...row) => {
    const [, arrange, message, call] = row;

    arrange();
    script([call], []);
    const { result, events, insight } = await runTurn(message);

    expect(insight).toMatchObject({ outcome: "error", outcomeDetail: JEV_APP_WRITE_UNCONFIRMED });
    expect(insight.confirmedAppWrite).toBeUndefined();
    expect(result.stage.messages.at(-1)?.text).toBe(JEV_APP_WRITE_UNCONFIRMED);
    expect(events.some((event) => event.type === "error")).toBe(true);
  });

  test("a read is not a completed action", async () => {
    script([{ tool: "read_strata_page", input: { pageId: PAGE } }], []);
    const { result, insight } = await runTurn("Read my Strata page.");

    expect(readPage).toHaveBeenCalledTimes(1);
    expect(insight.outcome).toBe("error");
    expect(insight.confirmedAppWrite).toBeUndefined();
    expect(result.stage.messages.at(-1)?.text).toContain("Please try again");
  });

  test("a write waiting for approval never runs and is not counted", async () => {
    script([createCall], []);
    const { result, insight } = await runTurn("What is in Strata?");

    expect(createPage).not.toHaveBeenCalled();
    expect(saved).toHaveLength(1);
    expect(insight.confirmedAppWrite).toBeUndefined();
    expect(result.stage.messages.at(-1)?.text).toContain("Review the proposed action");
  });
});

describe("appWriteStatus", () => {
  const id = "row-1";
  const node = { ok: true, sessionId: "s", nodeId: "n", status: "generating" };
  const tasks = (action: string, count: number, extra = {}) => ({
    kind: "ergon-tasks",
    action,
    tasks: Array.from({ length: count }, (_, index) => ({ id: `task-${index}` })),
    count,
    ...extra,
  });
  const mise = (type: string) => ({ command: { type } });
  const event = { ok: true, path: "/remy/x", eventId: id };

  const cases: [string, unknown, unknown, "confirmed" | "unconfirmed" | null][] = [
    ["ergon_save_issue", { title: "A" }, { identifier: "ATLAS-4" }, "confirmed"],
    ["ergon_save_issue", { title: "A" }, { id: "ATLAS-4", error: "Not saved" }, "unconfirmed"],
    ["ergon_save_issue", { title: "A" }, { id: "ATLAS-4", isError: true }, "unconfirmed"],
    ["ergon_save_comment", { issueId: "ATLAS-4" }, { id: "comment", body: "Done" }, "confirmed"],
    ["ergon_save_comment", { issueId: "ATLAS-4" }, { body: "Done" }, "unconfirmed"],
    ["create_rabbit_hole", {}, node, "confirmed"],
    ["create_rabbit_hole_node", {}, node, "confirmed"],
    ["create_rabbit_hole", {}, { ok: true, status: "generating" }, "unconfirmed"],
    ["rename_strata_page", {}, { ok: true, pageId: id, title: "A" }, "confirmed"],
    ["replace_strata_section", {}, { ok: true, pageId: id, section: "summary" }, "confirmed"],
    ["mise_plan", mise("INITIATE_PLAN"), event, "confirmed"],
    ["mise_plan", mise("REMOVE_RECIPE"), event, "unconfirmed"],
    ["mise_plan", mise("SHOW_VIEW"), { ok: true, plan: {} }, null],
    ["manage_tasks", { command: "CREATE_TASKS", tasks: [{}] }, tasks("created", 1), "confirmed"],
    ["manage_tasks", { command: "CREATE_TASKS", tasks: [{}, {}] }, tasks("created", 1), "unconfirmed"],
    [
      "manage_tasks",
      { command: "CREATE_TASKS", tasks: [{}] },
      tasks("created", 0, { error: "Insert failed" }),
      "unconfirmed",
    ],
    ["manage_tasks", { command: "COMPLETE_TASK" }, tasks("completed", 1), "confirmed"],
    ["manage_tasks", { command: "LIST_TASKS" }, tasks("listed", 1), null],
    ["prep_plan", { command: "PLACE_MEAL" }, { action: "placed", placements: [{ id }] }, "confirmed"],
    ["prep_plan", { command: "CLEAR_SLOT" }, { action: "cleared", count: 1 }, "unconfirmed"],
    ["prep_plan", { command: "LIST_WEEK" }, { action: "listed", placements: [{ id }] }, null],
    ["read_strata_page", {}, { ok: true, pageId: id }, null],
    ["some_new_tool", {}, { ok: true, id }, null],
    ["toString", {}, { ok: true, id }, null],
  ];

  test.each(cases)("%s %j → %j is %p", (name, input, output, expected) => {
    expect(appWriteStatus(name, input, output)).toBe(expected);
  });
});
