import { afterAll, beforeEach, expect, mock, test } from "bun:test";

import { RespondOutputBudgetExceededError } from "@/lib/jev-stage/budget";
import {
  emptyJevStageBundle,
  type JevStageActionKind,
  type JevStageBundle,
  type JevStageStreamEvent,
} from "@/lib/jev-stage/schema";

const store = { ...(await import("@/lib/jev-stage/store")) };
const steering = { ...(await import("@/lib/jev-stage/steering")) };
const router = { ...(await import("@/lib/jev-stage/router")) };
const respond = { ...(await import("@/lib/jev-stage/respond")) };
const orchestrate = { ...(await import("@/lib/jev-stage/orchestrate")) };
const budget = { ...(await import("@/lib/api/plan-budget-gate")) };
const limiter = { ...(await import("@/lib/rate-limit/llm")) };
const stageWorkers = { ...(await import("@/lib/stage/subagents")) };
const scheduleWorkers = mock(stageWorkers.scheduleStageSubagents);

let bundle: JevStageBundle;
let action: JevStageActionKind;
let admission: number;
const call = {
  id: "model-call",
  operation: "respond",
  model: "test",
  inputTokens: 10,
  outputTokens: 1,
  cachedInputTokens: 0,
  costUsd: 0,
  latencyMs: 10,
  timeToFirstTokenMs: null,
  tokensPerSecond: null,
};
const response = {
  text: "",
  summary: null,
  designBrief: null,
  effects: respond.emptyJevRespondEffects(),
  model: "test",
  call,
  limitError: null,
  approvalCount: 0,
  appWrite: null,
};
const orchestration = {
  text: "",
  summary: null,
  designBrief: null,
  specialists: [],
  model: "test",
  call: { ...call, operation: "orchestrate" },
  arcadiaThreadId: null,
};
const streamRespond = mock(respond.streamJevRespond);
const applyEffects = mock(respond.applyJevRespondEffects);
const streamOrchestrate = mock(orchestrate.streamJevOrchestrate);

mock.module("@/lib/jev-stage/store", () => ({
  ...store,
  beginJevStageRequest: async () => admission,
  endJevStageRequest: async () => undefined,
  finishJevStageRequest: async (
    _owner: string,
    _id: string,
    _lease: string,
    _admittedUntil: number,
    next: JevStageBundle
  ) => {
    bundle = next;
  },
  hasJevStageRequest: async () => false,
  mutateJevStage: async (_owner: string, update: Parameters<typeof store.mutateJevStage>[1]) => {
    bundle = await update(bundle);
    return bundle;
  },
  readJevStage: async () => bundle,
  releaseJevStageLease: async () => undefined,
  waitForJevStageLease: async () => "lease",
}));
mock.module("@/lib/stage/subagents", () => ({
  ...stageWorkers,
  scheduleStageSubagents: scheduleWorkers,
}));
mock.module("@/lib/jev-stage/steering", () => ({
  ...steering,
  jevStageWorkers: async () => [],
  withJevStageSteering: (_owner: string, _turn: string, _goal: string, run: () => unknown) => run(),
}));
mock.module("@/lib/jev-stage/router", () => ({
  ...router,
  routeJevStage: async () => {
    const selected = { kind: action, confidence: 1, reason: "Test route", args: {} };

    return {
      route: { candidates: [selected] },
      selected,
      ranked: [selected],
      fellBack: false,
      fallbackReason: null,
      routerMs: 0,
      source: "jev",
      choice: action,
      usage: { inputTokens: 0, outputTokens: 0 },
      costUsd: 0,
      request: { state: {}, questions: {} },
    };
  },
}));
mock.module("@/lib/jev-stage/respond", () => ({
  ...respond,
  streamJevRespond: streamRespond,
  applyJevRespondEffects: applyEffects,
}));
mock.module("@/lib/jev-stage/orchestrate", () => ({
  ...orchestrate,
  streamJevOrchestrate: streamOrchestrate,
}));
mock.module("@/lib/api/plan-budget-gate", () => ({
  ...budget,
  requirePlanBudget: async () => null,
}));
mock.module("@/lib/rate-limit/llm", () => ({
  ...limiter,
  checkLlmMessageLimit: async () => ({ success: true }),
}));

const { JevStageTurnError, runJevStageTurn } = await import("@/lib/jev-stage/turn");
const { scheduleJevStageSpecialists } = await import("@/lib/jev-stage/specialists");

afterAll(() => {
  mock.module("@/lib/jev-stage/store", () => store);
  mock.module("@/lib/jev-stage/steering", () => steering);
  mock.module("@/lib/jev-stage/router", () => router);
  mock.module("@/lib/jev-stage/respond", () => respond);
  mock.module("@/lib/jev-stage/orchestrate", () => orchestrate);
  mock.module("@/lib/api/plan-budget-gate", () => budget);
  mock.module("@/lib/rate-limit/llm", () => limiter);
  mock.module("@/lib/stage/subagents", () => stageWorkers);
});
beforeEach(() => {
  bundle = emptyJevStageBundle();
  action = "respond";
  admission = 1;
  scheduleWorkers.mockReset().mockImplementation(() => undefined);
  streamRespond.mockReset().mockResolvedValue(response);
  applyEffects.mockReset().mockImplementation(respond.applyJevRespondEffects);
  streamOrchestrate.mockReset().mockResolvedValue(orchestration);
});

async function runTurn(message: string, voiceTurn?: boolean) {
  const events: JevStageStreamEvent[] = [];
  const result = await runJevStageTurn({
    ownerId: "turn-owner",
    clerkUserId: "turn-clerk",
    requestId: crypto.randomUUID(),
    message,
    voiceTurn,
    emit: (event) => events.push(event),
  });

  return { result, events };
}

const walkthrough = `The turn starts at the router. ${"Respond then streams the answer and the designer lays it out. ".repeat(6)}`;

test("a turn preserves the Arcadia parent created during dispatch and on later saves", async () => {
  const threadId = crypto.randomUUID();
  action = "orchestrate";
  streamOrchestrate.mockImplementationOnce(async () => {
    bundle = { ...bundle, arcadiaThreadId: threadId };
    return { ...orchestration, arcadiaThreadId: threadId, text: "Dispatched." };
  });
  await runTurn("Ask for a plan.");
  expect(bundle.arcadiaThreadId).toBe(threadId);

  action = "respond";
  streamRespond.mockResolvedValue({ ...response, text: "Here it is." });
  await runTurn("Show the plan.");
  expect(bundle.arcadiaThreadId).toBe(threadId);
});

test("a specialist's usage update keeps the Arcadia parent and records the call", async () => {
  const threadId = crypto.randomUUID();
  streamRespond.mockResolvedValue({
    ...response,
    effects: { ...respond.emptyJevRespondEffects(), subagents: [{ name: "Mira", goal: "Read" }] },
  });
  await runTurn("Ask Mira to read the brief.");
  bundle = { ...bundle, arcadiaThreadId: threadId };
  scheduleJevStageSpecialists({ ownerId: "turn-owner", clerkUserId: "turn-clerk" }, bundle.stage);
  const runtime = scheduleWorkers.mock.calls[0]![2]!;
  const job = bundle.stage.subagents![0]!;

  await runtime.onUsage!(job, {
    model: "test",
    inputTokens: 2,
    outputTokens: 1,
    steps: [],
    clock: { started: performance.now(), firstTokenAt: null },
  });
  expect(bundle.insights.at(-1)?.calls.at(-1)?.id).toBe(job.id);
  expect(bundle.arcadiaThreadId).toBe(threadId);
});

test("a voice turn keeps the unclipped answer and its brief for the voice to narrate", async () => {
  streamRespond.mockResolvedValue({ ...response, text: walkthrough, designBrief: "Router → Respond" });
  const { result } = await runTurn("Walk me through a turn.", true);

  expect(streamRespond.mock.calls[0]?.[0]).toMatchObject({ voiceTurn: true });
  expect(result.stage.messages.at(-1)?.text).toBe(
    "The turn starts at the router. I’ve put the rest on Stage."
  );
  expect(result.insights.at(-1)?.voiceSource).toEqual({
    answer: walkthrough.trim(),
    stageBrief: "Router → Respond",
  });
});

test("a typed turn stores no voice source and keeps its reply", async () => {
  streamRespond.mockResolvedValue({ ...response, text: walkthrough, designBrief: "Router → Respond" });
  const { result } = await runTurn("Walk me through a turn.");

  expect(streamRespond.mock.calls[0]?.[0]).not.toMatchObject({ voiceTurn: true });
  expect(result.stage.messages.at(-1)?.text).toBe(walkthrough.trim());
  expect(result.insights.at(-1)?.voiceSource).toBeUndefined();
});

test("a voice turn promoted onto Stage keeps the full answer, not the designer wrapper", async () => {
  streamRespond.mockResolvedValue({ ...response, text: walkthrough });
  const { result } = await runTurn("Walk me through a turn.", true);

  expect(result.insights.at(-1)?.voiceSource).toEqual({ answer: walkthrough.trim(), stageBrief: null });
});

test("a voice turn that failed speaks its notice, with no voice source", async () => {
  // A note that could otherwise be narrated: only the failure check keeps it out.
  applyEffects.mockImplementation(({ state }) => ({ state, note: "There wasn’t room to file that." }));
  const { result } = await runTurn("File that.", true);

  expect(result.insights.at(-1)?.outcome).not.toBe("ok");
  expect(result.insights.at(-1)?.voiceSource).toBeUndefined();
});

test("a voice turn that hit a limit speaks its notice, not the partial text", async () => {
  streamRespond.mockResolvedValue({
    ...response,
    text: "The turn starts at the router.",
    limitError: new RespondOutputBudgetExceededError("test", 10, 0.5, 0.25),
  });
  const { result } = await runTurn("Walk me through a turn.", true);

  expect(result.insights.at(-1)?.outcome).toBe("limit_error");
  expect(result.insights.at(-1)?.voiceSource).toBeUndefined();
});

test("Respond persists an applied Stage action without an assistant message", async () => {
  streamRespond.mockResolvedValue({
    ...response,
    effects: { ...respond.emptyJevRespondEffects(), view: { kind: "overview", id: null } },
  });
  const { result, events } = await runTurn("Show all Stage pieces.");

  expect(result.stage.viewCommand?.target).toEqual({ kind: "overview", id: null });
  expect(result.stage.messages.map((message) => message.role)).toEqual(["user"]);
  expect(result.insights.at(-1)?.outcome).toBe("ok");
  expect(events.some((event) => event.type === "delta" || event.type === "error")).toBe(false);
  expect(events.at(-1)?.type).toBe("done");
});

test("a Stage note after a confirmed app write is a note, not a failure", async () => {
  streamRespond.mockResolvedValue({
    ...response,
    appWrite: { status: "confirmed", tool: "create_strata_page" },
  });
  applyEffects.mockImplementation(({ state }) => ({ state, note: "There wasn’t room to file that." }));
  const { result, events } = await runTurn("Create the page and file that.");

  expect(result.stage.messages.at(-1)?.text).toBe("There wasn’t room to file that.");
  expect(result.insights.at(-1)).toMatchObject({
    outcome: "ok",
    confirmedAppWrite: "create_strata_page",
  });
  expect(events.some((event) => event.type === "error")).toBe(false);
});

test.each([
  ["confirmed", "already saved"],
  ["unconfirmed", "Check the app before trying again"],
] as const)("a limit after a %s app write stays a limit and says so", async (status, notice) => {
  streamRespond.mockResolvedValue({
    ...response,
    limitError: new RespondOutputBudgetExceededError("test", 10, 0.5, 0.25),
    appWrite: { status, tool: "create_strata_page" },
  });
  const { result, events } = await runTurn("Create the page.");

  expect(result.insights.at(-1)?.outcome).toBe("limit_error");
  expect(result.stage.messages.at(-1)?.text).toContain(notice);
  expect(events.find((event) => event.type === "limit_error")).toMatchObject({
    message: expect.stringContaining(notice),
  });
});

test("clearing an already empty Stage still completes the requested action", async () => {
  streamRespond.mockResolvedValue({
    ...response,
    effects: { ...respond.emptyJevRespondEffects(), clearPieces: true },
  });
  const { result } = await runTurn("Clear the Stage.");

  expect(result.stage.widgets).toEqual([]);
  expect(result.stage.messages.map((message) => message.role)).toEqual(["user"]);
  expect(result.insights.at(-1)?.outcome).toBe("ok");
});

test("Orchestrate persists a confirmed dispatch without reprocessing the turn", async () => {
  action = "orchestrate";
  streamOrchestrate.mockResolvedValue({
    ...orchestration,
    specialists: [{ name: "Mira", goal: "List projects", backend: "arcadia" }],
  });
  const { result, events } = await runTurn("Ask Mira to list projects.");

  expect(streamRespond).not.toHaveBeenCalled();
  expect(result.stage.subagents).toMatchObject([{ name: "Mira", status: "working" }]);
  expect(result.stage.messages.map((message) => message.role)).toEqual(["user"]);
  expect(result.insights.at(-1)?.outcome).toBe("ok");
  expect(events.at(-1)?.type).toBe("done");
});

test("a resend of a request that is still running says so, apart from a full Stage", async () => {
  admission = store.JEV_STAGE_REQUEST_RUNNING;
  const running = await runTurn("Send again.").catch((error: unknown) => error);

  expect(running).toBeInstanceOf(JevStageTurnError);
  expect(running).toMatchObject({ status: 409, code: "turn_running" });

  admission = store.JEV_STAGE_REQUEST_FULL;
  const full = await runTurn("Send again.").catch((error: unknown) => error);

  expect(full).toMatchObject({ status: 429, code: "stage_busy" });
  expect((full as Error).message).toContain("four active requests");
  expect(streamRespond).not.toHaveBeenCalled();
});

test("Orchestrate falls back and reports an error if both hops leave no outcome", async () => {
  action = "orchestrate";
  streamRespond.mockResolvedValue({
    ...response,
    summary: "Background note unrelated to the requested result.",
  });
  const { result, events } = await runTurn("Find the answer.");

  expect(streamRespond).toHaveBeenCalledTimes(1);
  expect(result.insights.at(-1)).toMatchObject({ fellBack: true, outcome: "error" });
  expect(result.stage.messages.at(-1)?.text).toContain("Please try again");
  expect(events.some((event) => event.type === "error")).toBe(true);
});
