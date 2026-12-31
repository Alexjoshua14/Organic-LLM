import { afterAll, beforeAll, beforeEach, describe, expect, mock, test } from "bun:test";

import type {
  JevStageActionKind,
  JevStageBundle,
  JevStageCandidate,
  JevStageStreamEvent,
} from "@/lib/jev-stage/schema";
import type { SplitGenerate } from "@/lib/jev-stage/split";
import type { StageState } from "@/lib/stage/schema";

type Store = typeof import("@/lib/jev-stage/store");
type Steering = typeof import("@/lib/jev-stage/steering");
type Router = typeof import("@/lib/jev-stage/router");
type Respond = typeof import("@/lib/jev-stage/respond");
type Orchestrate = typeof import("@/lib/jev-stage/orchestrate");
type SplitLive = typeof import("@/lib/jev-stage/split-live");
type BudgetGate = typeof import("@/lib/api/plan-budget-gate");
type Limiter = typeof import("@/lib/rate-limit/llm");
type Schema = typeof import("@/lib/jev-stage/schema");
type RunTurn = (typeof import("@/lib/jev-stage/turn"))["runJevStageTurn"];
type RespondResult = Awaited<ReturnType<Respond["streamJevRespond"]>>;

/** One request the splitter finds, with the action Jev picks for it. */
type Planned = {
  text: string;
  kind: JevStageActionKind;
  args?: Record<string, unknown>;
  correctionTarget?: string;
};

/**
 * The contract for running several requests in one turn (COA-1078). To start work, change
 * `describe.todo` to `describe`. Every mock and app import stays in this suite's hooks, because
 * Bun skips them while it is a todo and they would otherwise leak into other test files.
 */
describe.todo("a Jev Stage turn with several requests", () => {
  const OVERVIEW = { kind: "overview", id: null } as const;
  const fileTideClock: Planned = {
    text: "file tide clock as an idea",
    kind: "captures",
    args: { captures: [{ text: "tide clock", collection: "Ideas" }] },
  };
  const showOverview: Planned = {
    text: "show the overview",
    kind: "view_switch",
    args: { view: OVERVIEW },
  };

  let store: Store;
  let steering: Steering;
  let router: Router;
  let respond: Respond;
  let orchestrate: Orchestrate;
  let splitLive: SplitLive;
  let budgetGate: BudgetGate;
  let limiter: Limiter;
  let schema: Schema;
  let runJevStageTurn: RunTurn;

  let bundle: JevStageBundle;
  let saves: number;
  let planned: Planned[];
  let workers: Awaited<ReturnType<Steering["jevStageWorkers"]>>;

  const splitGenerate = mock<SplitGenerate>();
  const routeWhole = mock<Router["routeJevStage"]>();
  const routeRequests = mock<Router["routeJevStageRequests"]>();
  const streamRespond = mock<Respond["streamJevRespond"]>();
  const submitCorrection = mock<Steering["submitJevCorrection"]>();

  function decide(
    kind: JevStageActionKind,
    args: Record<string, unknown> = {},
    correctionTarget?: string
  ) {
    const selected: JevStageCandidate = { kind, confidence: 1, reason: "Test route", args };

    return {
      route: { candidates: [selected] },
      selected,
      ranked: [selected],
      fellBack: false,
      fallbackReason: null,
      source: "jev" as const,
      choice: kind,
      correctionTarget,
    };
  }

  const routerCall = {
    routerMs: 0,
    source: "jev" as const,
    usage: { inputTokens: 0, outputTokens: 0 },
    costUsd: 0,
    request: { state: {}, questions: {} },
  };

  function reply(text: string, overrides: Partial<RespondResult> = {}): RespondResult {
    return {
      text,
      summary: null,
      designBrief: null,
      effects: respond.emptyJevRespondEffects(),
      model: "test",
      call: {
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
      },
      limitError: null,
      approvalCount: 0,
      ...overrides,
    };
  }

  beforeAll(async () => {
    store = { ...(await import("@/lib/jev-stage/store")) };
    steering = { ...(await import("@/lib/jev-stage/steering")) };
    router = { ...(await import("@/lib/jev-stage/router")) };
    respond = { ...(await import("@/lib/jev-stage/respond")) };
    orchestrate = { ...(await import("@/lib/jev-stage/orchestrate")) };
    splitLive = { ...(await import("@/lib/jev-stage/split-live")) };
    budgetGate = { ...(await import("@/lib/api/plan-budget-gate")) };
    limiter = { ...(await import("@/lib/rate-limit/llm")) };
    schema = await import("@/lib/jev-stage/schema");

    mock.module("@/lib/jev-stage/store", () => ({
      ...store,
      beginJevStageRequest: async () => 1,
      endJevStageRequest: async () => undefined,
      finishJevStageRequest: async (
        _owner: string,
        _id: string,
        _lease: string,
        _admittedUntil: number,
        next: JevStageBundle
      ) => {
        saves += 1;
        bundle = next;
      },
      hasJevStageRequest: async () => false,
      readJevStage: async () => bundle,
      releaseJevStageLease: async () => undefined,
      waitForJevStageLease: async () => "lease",
    }));
    mock.module("@/lib/jev-stage/steering", () => ({
      ...steering,
      jevStageWorkers: async () => workers,
      submitJevCorrection: submitCorrection,
      withJevStageSteering: (_owner: string, _turn: string, _goal: string, run: () => unknown) =>
        run(),
    }));
    mock.module("@/lib/jev-stage/router", () => ({
      ...router,
      routeJevStage: routeWhole,
      routeJevStageRequests: routeRequests,
    }));
    mock.module("@/lib/jev-stage/respond", () => ({ ...respond, streamJevRespond: streamRespond }));
    mock.module("@/lib/jev-stage/orchestrate", () => ({
      ...orchestrate,
      streamJevOrchestrate: async () => {
        throw new Error("No test here routes to Orchestrate");
      },
    }));
    mock.module("@/lib/jev-stage/split-live", () => ({
      ...splitLive,
      createLiveSplitGenerate: () => splitGenerate,
    }));
    mock.module("@/lib/api/plan-budget-gate", () => ({
      ...budgetGate,
      requirePlanBudget: async () => null,
    }));
    mock.module("@/lib/rate-limit/llm", () => ({
      ...limiter,
      checkLlmMessageLimit: async () => ({ success: true }),
    }));

    ({ runJevStageTurn } = await import("@/lib/jev-stage/turn"));
  });

  afterAll(() => {
    mock.module("@/lib/jev-stage/store", () => store);
    mock.module("@/lib/jev-stage/steering", () => steering);
    mock.module("@/lib/jev-stage/router", () => router);
    mock.module("@/lib/jev-stage/respond", () => respond);
    mock.module("@/lib/jev-stage/orchestrate", () => orchestrate);
    mock.module("@/lib/jev-stage/split-live", () => splitLive);
    mock.module("@/lib/api/plan-budget-gate", () => budgetGate);
    mock.module("@/lib/rate-limit/llm", () => limiter);
  });

  beforeEach(() => {
    bundle = schema.emptyJevStageBundle();
    saves = 0;
    planned = [];
    workers = [];
    splitGenerate.mockReset().mockImplementation(async () => ({
      quotes: planned.map((request) => request.text),
      model: "test/splitter",
    }));
    routeWhole.mockReset().mockImplementation(async () => ({ ...routerCall, ...decide("respond") }));
    routeRequests.mockReset().mockImplementation(async ({ requests }) => ({
      ...routerCall,
      routed: requests.map((request) => {
        const plan = planned.find((entry) => entry.text === request.text);

        if (!plan) throw new Error(`No planned action for "${request.text}"`);

        return { request, ...decide(plan.kind, plan.args, plan.correctionTarget) };
      }),
    }));
    streamRespond.mockReset().mockImplementation(async () => reply("Here is the answer."));
    submitCorrection.mockReset().mockImplementation(async ({ target }) => ({
      targetTurnId: target.turnId,
      status: "delivered",
    }));
  });

  async function runTurn(
    message: string,
    options: { splitRequests?: boolean; voiceTurn?: boolean } = { splitRequests: true }
  ) {
    const turnId = crypto.randomUUID();
    const events: JevStageStreamEvent[] = [];
    const { stage, insights } = await runJevStageTurn({
      ownerId: "turn-owner",
      clerkUserId: "turn-clerk",
      requestId: turnId,
      message,
      ...options,
      emit: (event) => events.push(event),
    });

    return { turnId, stage, insights, insight: insights.at(-1)!, events };
  }

  function filedIdeas(state: StageState) {
    return state.widgets.flatMap((widget) =>
      widget.kind === "collection" ? widget.items.map((item) => item.text) : []
    );
  }

  function userMessages(state: StageState) {
    return state.messages
      .filter((entry) => entry.role === "user")
      .map(({ id, text }) => ({ id, text }));
  }

  test("filing an idea and showing the overview both happen in one saved turn", async () => {
    const message = "File tide clock as an idea, then show the overview";
    planned = [{ ...fileTideClock, text: "File tide clock as an idea" }, showOverview];
    const { turnId, stage, insights, insight } = await runTurn(message);

    expect(filedIdeas(stage)).toEqual(["tide clock"]);
    expect(stage.viewCommand?.target).toEqual(OVERVIEW);
    // The client finds a turn's reply through the user message that carries the turn id.
    expect(userMessages(stage)).toEqual([{ id: turnId, text: message }]);
    expect(saves).toBe(1);
    expect(insights).toHaveLength(1);
    expect(insight).toMatchObject({ turnId, userMessage: message });
    expect(insight.requests).toMatchObject([
      { text: "File tide clock as an idea", selected: { kind: "captures" }, status: "ok" },
      { text: "show the overview", selected: { kind: "view_switch" }, status: "ok" },
    ]);
    expect(schema.JevStageTurnInsightSchema.safeParse(insight).success).toBe(true);
  });

  test("a later request sees the Stage an earlier one left", async () => {
    planned = [
      { ...fileTideClock, text: "File tide clock as an idea" },
      { text: "explain how it would work", kind: "respond" },
    ];
    await runTurn("File tide clock as an idea, then explain how it would work");

    expect(streamRespond).toHaveBeenCalledTimes(1);
    expect(filedIdeas(streamRespond.mock.calls[0]![0].state)).toEqual(["tide clock"]);
  });

  test("Respond answers its own request, with the full message only as the user's request", async () => {
    const message = "File tide clock as an idea, then explain how it would work";
    planned = [
      { ...fileTideClock, text: "File tide clock as an idea" },
      { text: "explain how it would work", kind: "respond" },
    ];
    await runTurn(message);
    const call = streamRespond.mock.calls[0]![0];

    expect(call.message).toBe("explain how it would work");
    expect(call.userRequest).toBe(message);
    // Seeing the whole message as history could make the model repeat the earlier request.
    expect(call.state.messages.map((entry) => entry.text)).not.toContain(message);
  });

  test("two designer briefs become two jobs with their own ids", async () => {
    planned = [
      {
        text: "Lay out the tide chart",
        kind: "designer_brief",
        args: { brief: "Lay out the tide chart" },
      },
      {
        text: "lay out the moon calendar",
        kind: "designer_brief",
        args: { brief: "lay out the moon calendar" },
      },
    ];
    const { turnId, stage, insight } = await runTurn(
      "Lay out the tide chart, then lay out the moon calendar"
    );
    const jobs = [stage.design, ...stage.pendingDesigns];
    const ids = jobs.map((job) => job!.id);

    expect(jobs.map((job) => job!.brief)).toEqual([
      "Lay out the tide chart",
      "lay out the moon calendar",
    ]);
    expect(new Set(ids).size).toBe(2);
    expect(ids).not.toContain(turnId);
    expect([...(insight.designIds ?? [])].sort()).toEqual([...ids].sort());
  });

  test("a request that hits a limit doesn't stop the next one", async () => {
    const { RespondOutputBudgetExceededError } = await import("@/lib/jev-stage/budget");
    planned = [{ text: "Explain how tides work", kind: "respond" }, fileTideClock];
    streamRespond.mockResolvedValueOnce(
      reply("", { limitError: new RespondOutputBudgetExceededError("test", 10, 0.5, 0.25) })
    );
    const { stage, insight } = await runTurn(
      "Explain how tides work, then file tide clock as an idea"
    );

    expect(filedIdeas(stage)).toEqual(["tide clock"]);
    expect(insight.requests?.map((request) => request.status)).toEqual(["limit_error", "ok"]);
    expect(saves).toBe(1);
  });

  test("a request that throws doesn't stop the next one", async () => {
    planned = [{ text: "Explain how tides work", kind: "respond" }, fileTideClock];
    streamRespond.mockRejectedValueOnce(new Error("Model unavailable"));
    const { stage, insight } = await runTurn(
      "Explain how tides work, then file tide clock as an idea"
    );

    expect(filedIdeas(stage)).toEqual(["tide clock"]);
    expect(insight.requests?.map((request) => request.status)).toEqual(["error", "ok"]);
    expect(saves).toBe(1);
  });

  test("an empty second result is an error even though the first request replied", async () => {
    planned = [
      { ...fileTideClock, text: "File tide clock as an idea" },
      { text: "explain how it would work", kind: "respond" },
    ];
    streamRespond.mockImplementation(async () => reply(""));
    const { stage, insight } = await runTurn(
      "File tide clock as an idea, then explain how it would work"
    );

    expect(filedIdeas(stage)).toEqual(["tide clock"]);
    expect(insight.requests?.map((request) => request.status)).toEqual(["ok", "error"]);
  });

  test("a view switch completes its request without asking Respond", async () => {
    // First in the turn, so no earlier reply can hide a fall-through.
    planned = [{ ...showOverview, text: "Show the overview" }, fileTideClock];
    const { stage, insight } = await runTurn("Show the overview, then file tide clock as an idea");

    expect(streamRespond).not.toHaveBeenCalled();
    expect(stage.viewCommand?.target).toEqual(OVERVIEW);
    expect(insight.requests?.map((request) => request.status)).toEqual(["ok", "ok"]);
  });

  test("when every request needs Respond, it answers the full message once", async () => {
    const message = "Explain how tides work, then compare spring and neap tides";
    planned = [
      { text: "Explain how tides work", kind: "respond" },
      { text: "compare spring and neap tides", kind: "respond" },
    ];
    const { turnId, stage } = await runTurn(message);

    expect(streamRespond).toHaveBeenCalledTimes(1);
    expect(streamRespond.mock.calls[0]![0].message).toBe(message);
    expect(userMessages(stage)).toEqual([{ id: turnId, text: message }]);
    expect(saves).toBe(1);
  });

  test("every Respond call in a turn shares one approval policy", async () => {
    planned = [
      { text: "Explain how tides work", kind: "respond" },
      fileTideClock,
      { text: "compare spring and neap tides", kind: "respond" },
    ];
    await runTurn(
      "Explain how tides work, then file tide clock as an idea, then compare spring and neap tides"
    );
    const policies = streamRespond.mock.calls.map(([call]) => call.approvalPolicy);

    expect(policies).toHaveLength(2);
    expect(policies[0]).toBeFunction();
    expect(policies[1]).toBe(policies[0]);
  });

  test("clearing inside a longer message keeps the pieces and claims nothing about restoring", async () => {
    const note = {
      id: crypto.randomUUID(),
      kind: "note" as const,
      title: "Tide notes",
      rect: { x: 8, y: 4, w: 11, h: 18 },
      text: "Keep me.",
    };
    bundle.stage.widgets = [note];
    planned = [{ text: "Clear the board", kind: "clear_pieces" }, showOverview];
    const { stage, insight, events } = await runTurn("Clear the board, then show the overview");
    const visible = [
      ...stage.messages.filter((entry) => entry.role === "assistant").map((entry) => entry.text),
      ...events.flatMap((event) => {
        if (event.type === "delta") return [event.text];

        return event.type === "error" ? [event.message] : [];
      }),
      ...(insight.requests ?? []).map((request) => request.detail ?? ""),
      insight.outcomeDetail ?? "",
    ].join("\n");

    expect(stage.widgets.map((widget) => widget.id)).toEqual([note.id]);
    expect(stage.viewCommand?.target).toEqual(OVERVIEW);
    expect(visible).not.toMatch(/restore|revision/i);
  });

  test("a correction goes out after the independent requests, under its own id", async () => {
    const target = {
      turnId: crypto.randomUUID(),
      hopId: crypto.randomUUID(),
      goal: "Draw a tide chart",
    };
    const order: string[] = [];
    workers = [target];
    planned = [
      {
        text: "Use metric units on the chart",
        kind: "respond",
        correctionTarget: target.turnId,
      },
      fileTideClock,
      { text: "compare spring and neap tides", kind: "respond" },
    ];
    streamRespond.mockImplementation(async () => {
      order.push("respond");

      return reply("Spring tides are larger.");
    });
    submitCorrection.mockImplementation(async () => {
      order.push("correction");

      return { targetTurnId: target.turnId, status: "delivered" };
    });
    const { turnId, stage } = await runTurn(
      "Use metric units on the chart, then file tide clock as an idea, then compare spring and neap tides"
    );
    const correction = submitCorrection.mock.calls[0]![0];

    expect(order).toEqual(["respond", "correction"]);
    expect(filedIdeas(stage)).toEqual(["tide clock"]);
    expect(correction.target.turnId).toBe(target.turnId);
    expect(correction.text).toBe("Use metric units on the chart");
    expect(correction.id).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    expect(correction.id).not.toBe(turnId);
  });

  describe("turns that stay whole", () => {
    const message = "File tide clock as an idea, then show the overview";

    function expectWholeTurn(turn: Awaited<ReturnType<typeof runTurn>>) {
      expect(routeWhole).toHaveBeenCalledTimes(1);
      expect(routeWhole.mock.calls[0]![0].message).toBe(message);
      expect(routeRequests).not.toHaveBeenCalled();
      expect(streamRespond.mock.calls[0]![0].message).toBe(message);
      expect(turn.insight.requests).toBeUndefined();
      expect(saves).toBe(1);
    }

    beforeEach(() => {
      planned = [{ ...fileTideClock, text: "File tide clock as an idea" }, showOverview];
    });

    test("a voice turn never calls the splitter", async () => {
      const turn = await runTurn(message, { splitRequests: true, voiceTurn: true });

      expect(splitGenerate).not.toHaveBeenCalled();
      expectWholeTurn(turn);
    });

    test("a turn that doesn't ask for splitting never calls the splitter", async () => {
      const turn = await runTurn(message, {});

      expect(splitGenerate).not.toHaveBeenCalled();
      expectWholeTurn(turn);
    });

    test("a message that comes back as one request is routed as before", async () => {
      planned = [{ text: message, kind: "respond" }];
      const turn = await runTurn(message);

      expect(splitGenerate).toHaveBeenCalledTimes(1);
      expectWholeTurn(turn);
    });

    test("a splitter failure routes the whole message", async () => {
      splitGenerate.mockImplementation(async () => {
        throw new Error("Splitter unavailable");
      });
      const turn = await runTurn(message);

      expect(splitGenerate).toHaveBeenCalledTimes(1);
      expectWholeTurn(turn);
    });
  });
});
