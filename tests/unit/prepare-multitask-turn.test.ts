import type { UIMessage } from "ai";
import type { Worktable } from "@/lib/llm/subagents/worktable/types";

import { describe, expect, mock, test } from "bun:test";

import {
  prepareArcadiaMultitaskTurn,
  type MultitaskTurnDeps,
  type PrepareMultitaskTurnInput,
} from "@/lib/llm/subagents/orchestrator/prepare-multitask-turn";
import { ORCHESTRATOR_MAX_AUTONOMOUS_DISPATCHES } from "@/lib/llm/subagents/orchestrator/constants";
import { createHeuristicThoughtRouter } from "@/lib/llm/subagents/orchestrator/thought-router";
import { uiMessageText } from "@/lib/llm/subagents/threads/messages";
import { emptyWorktable } from "@/lib/llm/subagents/worktable/types";
import { models } from "@/lib/schemas/chat-models";

const CHAT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const CHILD_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

function setup() {
  const router = createHeuristicThoughtRouter();
  const deps = {
    getLink: mock<MultitaskTurnDeps["getLink"]>(async () => null),
    isMultitaskEnabled: mock(async () => false),
    listChildren: mock<MultitaskTurnDeps["listChildren"]>(async () => []),
    ensureChild: mock(async () => CHILD_ID),
    loadMessages: mock(async () => []),
    appendMessages: mock(async () => true),
    setStatus: mock(async () => {}),
    recordUsage: mock(() => {}),
    enqueueWorker: mock(async () => {}),
    router: { route: mock(router.route) },
  } satisfies MultitaskTurnDeps;
  const writer = { write: mock(() => {}) };
  const input: PrepareMultitaskTurnInput = {
    chatId: CHAT_ID,
    ownerId: "owner",
    userText: "Have Reed implement the cache invalidation path.",
    modelId: "test-model",
    zeroDataRetention: true,
    deps,
    writer,
    // Router auto-dispatch: the ARCADIA_ORCHESTRATOR_DISPATCH_ENABLED=false path.
    orchestratorDispatch: false,
  };

  return { deps, writer, input };
}

function expectNoDelegation({ deps, writer }: ReturnType<typeof setup>) {
  expect(deps.router.route).not.toHaveBeenCalled();
  expect(deps.listChildren).not.toHaveBeenCalled();
  expect(deps.loadMessages).not.toHaveBeenCalled();
  expect(deps.ensureChild).not.toHaveBeenCalled();
  expect(deps.appendMessages).not.toHaveBeenCalled();
  expect(deps.setStatus).not.toHaveBeenCalled();
  expect(deps.enqueueWorker).not.toHaveBeenCalled();
  expect(writer.write).not.toHaveBeenCalled();
}

describe("Arcadia multitask delegation gate", () => {
  test("mode off keeps a routable task in the normal chat", async () => {
    const state = setup();

    expect(await prepareArcadiaMultitaskTurn(state.input)).toBeNull();
    expect(state.deps.isMultitaskEnabled).toHaveBeenCalledWith(CHAT_ID);
    expectNoDelegation(state);
  });

  test("existing workers and an explicit target cannot enable delegation while mode is off", async () => {
    for (const sendTarget of [
      { kind: "orchestrator" as const },
      { kind: "subagent" as const, agentId: "agent-coder" },
    ]) {
      const state = setup();
      state.deps.listChildren.mockResolvedValue([
        { threadId: CHILD_ID, agentId: "agent-coder", status: "working", statusAt: null },
      ]);

      expect(await prepareArcadiaMultitaskTurn({ ...state.input, sendTarget })).toBeNull();
      expectNoDelegation(state);
    }
  });

  test("mode on persists and queues the worker assignment", async () => {
    const { deps, input, writer } = setup();
    deps.isMultitaskEnabled.mockResolvedValue(true);

    const result = await prepareArcadiaMultitaskTurn(input);

    expect(result?.role).toBe("orchestrator");
    expect(result?.hasSubagentThreads).toBe(true);
    expect(deps.router.route).toHaveBeenCalledTimes(1);
    expect(deps.appendMessages).toHaveBeenCalledTimes(1);
    // The router chose this dispatch, so it can't change anything.
    expect(deps.appendMessages.mock.calls[0]).toMatchObject([
      CHILD_ID,
      [{ metadata: { access: "read" } }],
    ]);
    expect(deps.setStatus).toHaveBeenCalledWith(CHILD_ID, "working");
    expect(deps.enqueueWorker).toHaveBeenCalledTimes(1);
    expect(deps.enqueueWorker.mock.calls[0][0]).toMatchObject({
      modelId: models.anthropic.haiku.id,
      zeroDataRetention: true,
    });
    expect(writer.write).toHaveBeenCalledTimes(1);
  });

  test("fallback routing consolidates one specialist's thoughts and handles the rest inline", async () => {
    const { deps, input, writer } = setup();

    deps.isMultitaskEnabled.mockResolvedValue(true);
    await prepareArcadiaMultitaskTurn({
      ...input,
      userText:
        "Have Reed implement the exporter.\n\nHave Reed fix the exporter tests.\n\nHave Cass write the release notes.",
    });
    expect(deps.enqueueWorker).toHaveBeenCalledTimes(1);
    const queued = deps.enqueueWorker.mock.calls[0][0];

    expect(queued.goal.agentId).toBe("agent-coder");
    expect(queued.goal.goal).toContain("implement the exporter");
    expect(queued.goal.goal).toContain("fix the exporter tests");
    expect(writer.write.mock.calls[0][0].data.directThoughts).toContain(
      "Have Cass write the release notes."
    );
  });

  test("fallback routing does not queue work onto a currently working specialist", async () => {
    const { deps, input } = setup();

    deps.isMultitaskEnabled.mockResolvedValue(true);
    deps.listChildren.mockResolvedValue([
      {
        threadId: CHILD_ID,
        agentId: "agent-coder",
        status: "working",
        statusAt: new Date().toISOString(),
      },
    ]);
    await prepareArcadiaMultitaskTurn(input);
    expect(deps.enqueueWorker).not.toHaveBeenCalled();
  });

  test("turning mode off stops new assignments on the next turn", async () => {
    const { deps, input } = setup();
    deps.isMultitaskEnabled.mockResolvedValue(true);
    await prepareArcadiaMultitaskTurn(input);
    deps.isMultitaskEnabled.mockResolvedValue(false);

    expect(await prepareArcadiaMultitaskTurn(input)).toBeNull();
    expect(deps.router.route).toHaveBeenCalledTimes(1);
    expect(deps.enqueueWorker).toHaveBeenCalledTimes(1);
  });

  test("unavailable mode state keeps the request in the normal chat", async () => {
    const state = setup();
    state.deps.isMultitaskEnabled.mockRejectedValue(new Error("Mode state unavailable"));

    expect(await prepareArcadiaMultitaskTurn(state.input)).toBeNull();
    expectNoDelegation(state);
  });

  test("talking in a subagent's own thread preserves its identity without delegating", async () => {
    const state = setup();
    state.deps.getLink.mockResolvedValue({
      threadId: CHILD_ID,
      parentThreadId: CHAT_ID,
      agentId: "agent-coder",
    });

    const result = await prepareArcadiaMultitaskTurn({ ...state.input, chatId: CHILD_ID });

    expect(result?.role).toBe("subagent");
    expect(result?.systemFragments.join("\n")).toContain("Reed");
    expect(state.deps.isMultitaskEnabled).not.toHaveBeenCalled();
    expectNoDelegation(state);
  });
});

function memoryWorktableStore(initial: Partial<Worktable> = {}) {
  let state = { worktable: { ...emptyWorktable(), ...initial }, revision: null as string | null };
  let saves = 0;

  return {
    load: mock(async () => structuredClone(state)),
    save: mock(async (worktable: Worktable, previous: string | null) => {
      if (previous !== state.revision) return { status: "conflict" as const };
      saves += 1;
      state = { worktable: structuredClone(worktable), revision: `r${saves}` };

      return { status: "saved" as const, revision: state.revision };
    }),
    current: () => state.worktable,
  };
}

describe("Arcadia orchestrator-authored dispatch", () => {
  function orchestrating(initial?: Partial<Worktable>) {
    const state = setup();
    const store = memoryWorktableStore(initial);

    state.deps.isMultitaskEnabled.mockResolvedValue(true);
    Object.assign(state.deps, { openWorktable: () => store });
    state.input.orchestratorDispatch = true;

    return { ...state, store };
  }

  test("the orchestrator decides: no router call and nothing assigned before it speaks", async () => {
    const { deps, input, writer } = orchestrating();

    const result = await prepareArcadiaMultitaskTurn(input);
    const prompt = result?.systemFragments.join("\n\n") ?? "";

    expect(result?.role).toBe("orchestrator");
    expect(result?.orchestratorDispatch).toBe(true);
    expect(result?.worktable).not.toBeNull();
    expect(deps.router.route).not.toHaveBeenCalled();
    expect(deps.appendMessages).not.toHaveBeenCalled();
    expect(deps.enqueueWorker).not.toHaveBeenCalled();
    expect(writer.write).not.toHaveBeenCalled();
    expect(prompt).toContain("[Orchestrator]");
    expect(prompt).toContain("agentId=agent-coder");
    expect(prompt).toContain("[Worktable]\nNo saved bundles yet.");
  });

  test("a message sent straight to a subagent is still delivered verbatim", async () => {
    const { deps, input } = orchestrating();

    const result = await prepareArcadiaMultitaskTurn({
      ...input,
      sendTarget: { kind: "subagent", agentId: "agent-coder" },
    });

    expect(result?.systemFragments.join("\n")).toContain("Do not dispatch it again");
    expect(deps.router.route).not.toHaveBeenCalled();
    expect(deps.enqueueWorker).toHaveBeenCalledTimes(1);
    const [[, messages]] = deps.appendMessages.mock.calls as unknown as [[string, UIMessage[]]];

    expect(uiMessageText(messages[0]!)).toContain(input.userText);
    expect(messages[0]!.metadata).toMatchObject({ access: "write" });
    expect(deps.enqueueWorker.mock.calls[0][0].modelId).toBe(input.modelId);
  });

  test("the user speaking restores the automatic dispatch allowance; automatic turns do not", async () => {
    const auto = orchestrating({ autonomousDispatches: ORCHESTRATOR_MAX_AUTONOMOUS_DISPATCHES });
    const autoResult = await prepareArcadiaMultitaskTurn({
      ...auto.input,
      userText: "",
      autonomous: true,
    });

    expect(auto.store.current().autonomousDispatches).toBe(ORCHESTRATOR_MAX_AUTONOMOUS_DISPATCHES);
    expect(autoResult?.autonomousRemaining).toBe(0);
    expect(autoResult?.systemFragments.join("\n")).toContain("allowance is spent");

    const user = orchestrating({
      autonomousDispatches: 3,
      autonomousSince: "2026-11-12T07:00:00.000Z",
    });

    await prepareArcadiaMultitaskTurn(user.input);
    expect(user.store.current().autonomousDispatches).toBe(0);
    expect(user.store.current().autonomousSince).toBeNull();
  });

  test("a user-requested multi-round run keeps going on automatic turns", async () => {
    const { input, store } = orchestrating({ autonomousDispatches: 9 });
    const result = await prepareArcadiaMultitaskTurn({ ...input, userText: "", autonomous: true });
    const prompt = result?.systemFragments.join("\n") ?? "";

    expect(result?.autonomousRemaining).toBe(ORCHESTRATOR_MAX_AUTONOMOUS_DISPATCHES - 9);
    expect(prompt).toContain("continue it now");
    expect(prompt).not.toContain("finish here when possible");
    // The first automatic turn opens the spend window.
    expect(store.current().autonomousSince).toEqual(expect.any(String));
  });

  test("automatic turns stop at the spend ceiling, counted from the first automatic turn", async () => {
    const since = "2026-11-12T07:00:00.000Z";
    const { deps, input } = orchestrating({ autonomousSince: since });
    const sumSpendSince = mock(async () => ({ status: "ok" as const, usd: 50 }));

    Object.assign(deps, { sumSpendSince });

    const result = await prepareArcadiaMultitaskTurn({ ...input, userText: "", autonomous: true });

    expect(sumSpendSince).toHaveBeenCalledWith(new Date(since));
    expect(result?.autonomousRemaining).toBe(0);
    expect(result?.systemFragments.join("\n")).toContain("spend ceiling until the user speaks");
  });

  test("spend under the ceiling leaves the count allowance; an unreadable ledger fails closed", async () => {
    const under = orchestrating({ autonomousSince: "2026-11-12T07:00:00.000Z" });

    Object.assign(under.deps, { sumSpendSince: async () => ({ status: "ok", usd: 0.4 }) });
    expect(
      (await prepareArcadiaMultitaskTurn({ ...under.input, userText: "", autonomous: true }))
        ?.autonomousRemaining
    ).toBe(ORCHESTRATOR_MAX_AUTONOMOUS_DISPATCHES);

    const broken = orchestrating({ autonomousSince: "2026-11-12T07:00:00.000Z" });

    Object.assign(broken.deps, {
      sumSpendSince: async () => ({ status: "error", message: "boom" }),
    });
    expect(
      (await prepareArcadiaMultitaskTurn({ ...broken.input, userText: "", autonomous: true }))
        ?.autonomousRemaining
    ).toBe(0);
  });

  test("without worktable storage, an automatic turn counts its allowance from thread history", async () => {
    const { deps, input } = orchestrating();

    Object.assign(deps, {
      openWorktable: () => ({
        load: async () => null,
        save: async () => ({ status: "unavailable" }),
      }),
    });
    deps.loadMessages.mockResolvedValue([
      {
        id: "u1",
        role: "user",
        parts: [{ type: "text", text: "Research, then draft the architecture." }],
      },
      { id: "h1", role: "system", parts: [{ type: "text", text: "Lyra finished." }] },
      {
        id: "a1",
        role: "assistant",
        parts: [
          {
            type: "tool-dispatch_subagent",
            toolCallId: "t1",
            state: "output-available",
            input: {},
            output: { success: true },
          },
        ],
      },
    ] as never);

    const result = await prepareArcadiaMultitaskTurn({ ...input, userText: "", autonomous: true });
    const prompt = result?.systemFragments.join("\n") ?? "";

    expect(result?.autonomousRemaining).toBe(ORCHESTRATOR_MAX_AUTONOMOUS_DISPATCHES - 1);
    expect(prompt).toContain(`dispatch ${ORCHESTRATOR_MAX_AUTONOMOUS_DISPATCHES - 1} more time(s)`);
  });

  test("missing worktable storage still lets the orchestrator dispatch inline", async () => {
    const { deps, input } = orchestrating();

    Object.assign(deps, {
      openWorktable: () => ({
        load: async () => null,
        save: async () => ({ status: "unavailable" }),
      }),
    });
    const result = await prepareArcadiaMultitaskTurn(input);

    expect(result?.orchestratorDispatch).toBe(true);
    expect(result?.worktable).toBeNull();
    expect(result?.systemFragments.join("\n")).toContain("Worktable storage is unavailable");
  });
});
