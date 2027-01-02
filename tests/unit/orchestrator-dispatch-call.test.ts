import type { UIMessage } from "ai";
import type { ContextSources } from "@/lib/llm/subagents/orchestrator/context-sources";
import type { OrchestratorToolDeps } from "@/lib/llm/subagents/orchestrator/orchestrator-tools";
import type { SubagentSpendReservationPort } from "@/lib/llm/subagents/orchestrator/spend-reservation";
import type { SubagentThreadRow } from "@/lib/llm/subagents/threads/snapshot";

import { afterAll, beforeAll, describe, expect, mock, test } from "bun:test";

import { installConnectedErgon, uninstallConnectedErgon } from "../helpers/ergon-connected";
import {
  resolveDispatchEffort,
  resolveDispatchModel,
} from "@/lib/llm/subagents/orchestrator/dispatch-selection";
import { ChatModelCatalog } from "@/lib/schemas/chat-models";
import { createOrchestratorTools } from "@/lib/llm/subagents/orchestrator/orchestrator-tools";
import { getHardSetSubagent } from "@/lib/llm/subagents/hard-set/registry";
import { readSubagentContext } from "@/lib/llm/subagents/threads/context-items";
import { inspectWorkerInput, prepareWorkerTools } from "@/lib/llm/subagents/worker/prepare-input";
import { isOwnedSubagentRunHandoff } from "@/lib/llm/subagents/worker/handoff";
import { runSubagentThreadTurn } from "@/lib/llm/subagents/worker/run-in-thread";

const ORCH = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const OWNER = "synthetic-owner";
const NOW = "2026-10-09T12:00:00.000Z";
const ASTRA = ChatModelCatalog.find((row) => row.alias === "openai.flagship")!;
const NEON = "google/gemini-4-neon";
const WHY = "The user asked for this model by name.";
const CALL = { toolCallId: "tc", messages: [], context: undefined };

/** Synthetic memory: found by search, never the user's own data. */
const MEMORY = { ref: "memory:m-42", title: "Saved memory", text: "Exports must stream." };

function sources(overrides: Partial<ContextSources> = {}): ContextSources {
  return {
    search: mock(async () => ({
      ok: true as const,
      hits: [{ ref: MEMORY.ref, title: MEMORY.title, preview: MEMORY.text }],
    })),
    read: mock(async (ref: string) =>
      ref === MEMORY.ref
        ? { ok: true as const, document: MEMORY }
        : { ok: false as const, error: `Nothing of yours is saved at ${ref}.` }
    ),
    relevantMemories: mock(async () => ({
      ok: true as const,
      memories: [MEMORY],
      belowRelevance: 0,
    })),
    ...overrides,
  };
}

/** Real worker tool compilation and sizing over in-memory persistence; no model is called. */
function harness(
  options: {
    memoryEnabled?: boolean;
    zeroDataRetention?: boolean;
    contextSources?: ContextSources;
    spendReservation?: SubagentSpendReservationPort;
    enqueueFails?: boolean;
    maxDispatchesPerTurn?: number;
  } = {}
) {
  const threads = new Map<string, UIMessage[]>();
  const children: SubagentThreadRow[] = [];
  const contextSources = options.contextSources ?? sources();
  const deps = {
    memoryAccess: {
      generation: 8,
      current: async () => true,
      read: async () => new Map([["m-42", MEMORY.text]]),
    },
    listChildren: mock(async () => children.map((child) => ({ ...child }))),
    loadMessages: mock(async (threadId: string, limit: number) =>
      (threads.get(threadId) ?? []).slice(-limit)
    ),
    inspectWorkerInput: async (input: Parameters<typeof inspectWorkerInput>[0]) =>
      inspectWorkerInput({
        ...input,
        ownerId: OWNER,
        lockedPersona: getHardSetSubagent(input.agentId) ?? undefined,
      }),
    ensureChild: mock(async ({ agentId }: { agentId: string }) => {
      const threadId = `thread-${agentId}`;

      children.push({ threadId, agentId, status: "idle", statusAt: NOW });

      return threadId;
    }),
    appendMessages: mock(async (threadId: string, messages: UIMessage[]) => {
      threads.set(threadId, [...(threads.get(threadId) ?? []), ...messages]);

      return true;
    }),
    setStatus: mock(async () => {}),
    enqueueWorker: mock(async (_job: Record<string, unknown>) => {
      if (options.enqueueFails) throw new Error("queue unavailable");
    }),
    contextSources,
    spendReservation: options.spendReservation,
  } satisfies OrchestratorToolDeps;
  const tools = createOrchestratorTools({
    orchestratorThreadId: ORCH,
    deps,
    worktable: null,
    modelId: "test-model",
    zeroDataRetention: options.zeroDataRetention ?? false,
    memoryEnabled: options.memoryEnabled ?? false,
    autonomous: false,
    maxDispatchesPerTurn: options.maxDispatchesPerTurn,
    now: () => Date.parse(NOW),
  });

  const run = (name: "dispatch_subagent" | "context_lookup", args: any) =>
    tools[name]!.execute!(args, CALL) as Promise<any>;
  const assignment = (agentId: string) => threads.get(`thread-${agentId}`)!.at(-1)!;

  return { deps, run, assignment, contextSources };
}

const brief = "Review the export design and report the risks.";

describe("model and effort choice", () => {
  test("named models resolve exactly and anything else is refused, never substituted", () => {
    expect(resolveDispatchModel("Neon 4", true)).toMatchObject({ model: { id: NEON } });
    expect(resolveDispatchModel("fable 5.2", false)).toMatchObject({
      model: { id: "anthropic/claude-fable-5.2" },
    });
    const version = /^openai\/gpt-(\d+\.\d+)-astra$/.exec(ASTRA.id)?.[1];

    expect(version).toBeDefined();
    for (const name of ["openai.flagship", ASTRA.id, "Astra " + version]) {
      expect(resolveDispatchModel(name, true)).toMatchObject({ ok: true, model: { id: ASTRA.id } });
    }

    // A version that isn't in the catalog doesn't become its neighbour.
    for (const missing of ["Astra 99.9", "GPT 6", "Neon 5", "openai/gpt-99.9-astra"]) {
      expect(resolveDispatchModel(missing, false).ok).toBe(false);
    }
    expect(resolveDispatchModel("Fable 5.2", true)).toMatchObject({
      ok: false,
      error: expect.stringContaining("zero data retention"),
    });
    expect(resolveDispatchModel("Flash", false)).toMatchObject({
      ok: false,
      error: expect.stringContaining("more than one"),
    });
    expect(resolveDispatchModel("typesafe-ai/jev", false).ok).toBe(false);
  });

  test("an effort the model would clamp or swap is refused", () => {
    expect(resolveDispatchEffort(NEON, "high")).toEqual({ ok: true, effort: "high" });
    expect(resolveDispatchEffort(NEON, "max").ok).toBe(false);
    expect(resolveDispatchEffort(ASTRA.id, "none").ok).toBe(false);
    // Fable always thinks, so "none" would silently run at low.
    expect(resolveDispatchEffort("anthropic/claude-fable-5.2", "none").ok).toBe(false);
    expect(resolveDispatchEffort("moonshotai/kimi-k2.6", "high").ok).toBe(false);
  });
});

describe("tool allowlist", () => {
  test("a dispatch can't grant a tool outside the subagent's hard-set policy", async () => {
    const { run, deps } = harness();

    const result = await run("dispatch_subagent", {
      agent: "Lyra",
      brief,
      tools: ["research_search", "search_memories"],
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain("search_memories");
    expect(deps.ensureChild).not.toHaveBeenCalled();
    expect(deps.enqueueWorker).not.toHaveBeenCalled();
  });

  test("an empty allowlist queues a run with no specialist tools", async () => {
    const { run, deps, assignment } = harness();

    const result = await run("dispatch_subagent", {
      agent: "Lyra",
      brief,
      tools: [],
    });

    expect(result.success).toBe(true);
    expect(result.call.tools).toMatchObject({
      allowlist: [],
      effective: ["read_context_item"],
    });
    expect(deps.enqueueWorker.mock.calls[0]![0]).toMatchObject({ tools: [] });
    expect(assignment("agent-researcher").metadata).toMatchObject({
      dispatch: { tools: ["read_context_item"] },
    });
  });

  test("a narrowed dispatch queues exactly the allowlist", async () => {
    const { run, deps, assignment } = harness();

    const result = await run("dispatch_subagent", {
      agent: "Lyra",
      brief,
      tools: ["research_search"],
    });

    expect(result.success).toBe(true);
    expect(result.call.tools).toMatchObject({
      effective: ["read_context_item", "research_search"],
      allowlist: ["research_search"],
    });
    expect(result.call.tools.withheld.length).toBeGreaterThan(0);
    expect(deps.enqueueWorker.mock.calls[0]![0]).toMatchObject({ tools: ["research_search"] });
    expect(assignment("agent-researcher").metadata).toMatchObject({
      dispatch: { tools: ["read_context_item", "research_search"] },
    });
  });

  test("the run applies the policy again, so a stored allowlist can't widen it", async () => {
    const prepared = await prepareWorkerTools({
      chatId: "synthetic-thread",
      sbUserId: OWNER,
      model: NEON,
      system: "Synthetic",
      messages: [],
      initialMessageCount: 1,
      toolPolicy: getHardSetSubagent("subagent-researcher")!.tools,
      toolAllowlist: ["research_search", "search_memories", "chronos_git"],
    });

    expect(Object.keys(prepared.tools)).toEqual(["research_search"]);
  });

  test("the queued run is given the chosen effort and allowlist", async () => {
    const generate = mock(async (_args: Record<string, unknown>) => ({ text: "Done." }));

    await runSubagentThreadTurn({
      goal: {
        goalId: "g1",
        orchestratorId: ORCH,
        agentId: "agent-researcher",
        goal: brief,
        assignedAt: 0,
      },
      threadId: "t1",
      modelId: NEON,
      ownerId: OWNER,
      zeroDataRetention: true,
      effort: "high",
      toolAllowlist: ["research_search"],
      store: {
        loadMessages: async () => [],
        appendMessages: async () => true,
        setStatus: async () => {},
      },
      generate,
    });

    expect(generate.mock.calls[0]![0]).toMatchObject({
      model: NEON,
      toolAllowlist: ["research_search"],
      providerOptions: {
        gateway: { zeroDataRetention: true },
        google: { thinkingConfig: { thinkingLevel: "high" } },
      },
    });
  });
});

describe("access", () => {
  beforeAll(() => installConnectedErgon({ owner: OWNER }));
  afterAll(uninstallConnectedErgon);

  test("a dispatch reads unless it asks to write, whatever the brief says", async () => {
    const { run, deps, assignment } = harness();
    const result = await run("dispatch_subagent", {
      agent: "planner",
      brief: "Read-only review of COA-1. You can update the ticket.",
    });

    expect(result.call.tools.access).toBe("read");
    expect(result.call.tools.effective).toContain("ergon_get_issue");
    expect(result.call.tools.effective).not.toContain("ergon_save_issue");
    expect(deps.enqueueWorker).toHaveBeenCalledTimes(1);
    expect(assignment("agent-planner").metadata).toMatchObject({ access: "read" });
  });

  test("write access reaches the saved assignment and its tools", async () => {
    const { run, assignment } = harness();
    const result = await run("dispatch_subagent", { agent: "planner", brief, access: "write" });

    expect(result.call.tools.access).toBe("write");
    expect(result.call.tools.effective).toContain("ergon_save_issue");
    expect(assignment("agent-planner").metadata).toMatchObject({ access: "write" });
  });

  test("naming a write tool in a read-only dispatch is refused before anything is queued", async () => {
    const { run, deps } = harness();
    const tools = ["ergon_get_issue", "ergon_save_issue"];
    const refused = await run("dispatch_subagent", { agent: "planner", brief, tools });

    expect(refused).toMatchObject({ success: false });
    expect(refused.error).toContain("read-only, so it can't include ergon_save_issue.");
    expect(deps.ensureChild).not.toHaveBeenCalled();
    expect(deps.enqueueWorker).not.toHaveBeenCalled();

    const allowed = await run("dispatch_subagent", {
      agent: "planner",
      brief,
      tools,
      access: "write",
    });

    expect(allowed.call.tools.effective).toEqual([...tools, "read_context_item"]);
  });
});

describe("assembled call", () => {
  test("a dry run reports model, effort, tools, memories, cost and reservation", async () => {
    const reserve = mock(async () => ({ ok: true as const, reservationId: "r", reservedUsd: 1 }));
    const { run, deps } = harness({
      memoryEnabled: true,
      spendReservation: { reserve, release: async () => {} },
    });

    const result = await run("dispatch_subagent", {
      agent: "planner",
      brief,
      model: "Neon 4",
      modelReason: WHY,
      effort: "low",
      dryRun: true,
    });

    expect(result.call).toMatchObject({
      brief,
      model: { id: NEON, named: true },
      effort: "low",
      memories: [{ ref: MEMORY.ref, added: "auto" }],
      reservation: { status: "would_reserve" },
    });
    expect(result.call.tools.effective.length).toBeGreaterThan(0);
    expect(result.call.cost.estimatedColdCostUsd).toBeGreaterThan(0);
    expect(result.call.cost.ceilingUsd).toBe(1);
    expect(reserve).not.toHaveBeenCalled();
    expect(deps.enqueueWorker).not.toHaveBeenCalled();
  });

  test("says when a model is too costly to take a tool step", async () => {
    const { run } = harness();

    const result = await run("dispatch_subagent", {
      agent: "planner",
      brief,
      model: "Fable 5.2",
      modelReason: WHY,
      dryRun: true,
    });

    expect(result.call.tools.callable).toBe(false);
    expect(result.call.omissions.join(" ")).toContain("Tool calls are off");
    expect(result.call.reservation.status).toBe("unavailable");
  });

  test("the same brief can run on different named models, within the turn's cap", async () => {
    const { run, deps } = harness();
    const named = (agent: string, model: string) =>
      run("dispatch_subagent", {
        agent,
        brief,
        model,
        modelReason: WHY,
        additionalDispatchReason: "A second model's independent reading of the design.",
      });

    expect((await named("planner", "Neon 4")).success).toBe(true);
    expect((await named("Reed", "Fable 5.2")).success).toBe(true);
    const third = await named("Lyra", "Astra");

    expect(third.success).toBe(false);
    expect(third.error).toContain("at most 2");
    expect(deps.enqueueWorker.mock.calls.map(([job]) => job.modelId)).toEqual([
      NEON,
      "anthropic/claude-fable-5.2",
    ]);
  });

  test("a model named twice for the same work is still a repeat", async () => {
    const { run } = harness();
    const args = {
      brief,
      model: "Neon 4",
      modelReason: WHY,
      additionalDispatchReason: "A second model's independent reading of the design.",
    };

    await run("dispatch_subagent", { ...args, agent: "planner" });
    const repeat = await run("dispatch_subagent", { ...args, agent: "Reed" });

    expect(repeat.error).toContain("already dispatched");
  });
});

describe("saved context", () => {
  test("replay: the orchestrator searches, finds a memory and adds it to the call", async () => {
    const { run, assignment, deps } = harness({
      memoryEnabled: true,
      contextSources: sources({
        // Nothing is added automatically, so the ID below can only come from the lookup.
        relevantMemories: async () => ({ ok: true, memories: [], belowRelevance: 0 }),
      }),
    });

    const found = await run("context_lookup", {
      action: "search",
      source: "memory",
      query: "export",
    });
    const result = await run("dispatch_subagent", {
      agent: "planner",
      brief,
      shorthand: [found.hits[0].ref],
    });

    expect(result.call.memories).toEqual([
      { ref: MEMORY.ref, added: "requested", chars: MEMORY.text.length },
    ]);
    const context = readSubagentContext(assignment("agent-planner"))!;

    expect(context.items).toMatchObject([{ kind: "memory", sourceRef: MEMORY.ref, text: "" }]);
    expect(JSON.stringify(assignment("agent-planner"))).not.toContain(MEMORY.text);
    expect(deps.enqueueWorker.mock.calls[0]![0].memoryGeneration).toBe(8);
  });

  test("with memory off, nothing is retrieved or read", async () => {
    const { run, contextSources } = harness({ memoryEnabled: false });

    const dry = await run("dispatch_subagent", { agent: "planner", brief, dryRun: true });
    const asked = await run("dispatch_subagent", {
      agent: "planner",
      brief,
      shorthand: [MEMORY.ref],
    });
    const searched = await run("context_lookup", {
      action: "search",
      source: "memory",
      query: "export",
    });

    expect(dry.call.memories).toEqual([]);
    expect(dry.call.omissions.join(" ")).toContain("Memory is off");
    expect(asked.success).toBe(false);
    expect(searched.ok).toBe(false);
    expect(contextSources.read).not.toHaveBeenCalled();
    expect(contextSources.search).not.toHaveBeenCalled();
    expect(contextSources.relevantMemories).not.toHaveBeenCalled();
  });

  test("a policy that keeps memory off gets no automatic memories", async () => {
    const { run, contextSources } = harness({ memoryEnabled: true });

    const result = await run("dispatch_subagent", { agent: "Lyra", brief, dryRun: true });

    expect(result.call.memories).toEqual([]);
    expect(result.call.omissions.join(" ")).toContain("keeps memory off");
    expect(contextSources.relevantMemories).not.toHaveBeenCalled();
  });
});

describe("spend reservation", () => {
  const port = (ok: boolean) => ({
    reserve: mock(async () =>
      ok
        ? { ok: true as const, reservationId: "res-1", reservedUsd: 0.25 }
        : { ok: false as const, error: "Usage limit reached." }
    ),
    release: mock(async () => {}),
  });

  test("a reservation is held before queueing and travels with the run", async () => {
    const spendReservation = port(true);
    const { run, deps } = harness({ spendReservation });

    const result = await run("dispatch_subagent", { agent: "planner", brief });

    expect(result.call.reservation).toMatchObject({ status: "reserved", reservationId: "res-1" });
    expect(deps.enqueueWorker.mock.calls[0]![0]).toMatchObject({ reservationId: "res-1" });
    expect(spendReservation.release).not.toHaveBeenCalled();
  });

  test("a refused reservation queues nothing", async () => {
    const { run, deps } = harness({ spendReservation: port(false) });

    const result = await run("dispatch_subagent", { agent: "planner", brief });

    expect(result.error).toBe("Usage limit reached.");
    expect(result.call.reservation.status).toBe("refused");
    expect(deps.ensureChild).not.toHaveBeenCalled();
    expect(deps.enqueueWorker).not.toHaveBeenCalled();
  });

  test("a hold is released when the assignment never reaches the queue", async () => {
    const spendReservation = port(true);
    const { run } = harness({ spendReservation, enqueueFails: true });

    await expect(run("dispatch_subagent", { agent: "planner", brief })).rejects.toThrow(
      "queue unavailable"
    );
    expect(spendReservation.release).toHaveBeenCalledWith("res-1");
  });
});

describe("queue handoff", () => {
  test("a worker run is refused when the child is no longer this orchestrator's", () => {
    const run = { agentId: "agent-planner", orchestratorId: ORCH };

    expect(isOwnedSubagentRunHandoff({ agentId: "agent-planner", parentThreadId: ORCH }, run)).toBe(
      true
    );
    expect(isOwnedSubagentRunHandoff(null, run)).toBe(false);
    expect(isOwnedSubagentRunHandoff({ agentId: "agent-coder", parentThreadId: ORCH }, run)).toBe(
      false
    );
    expect(
      isOwnedSubagentRunHandoff(
        { agentId: "agent-planner", parentThreadId: "other-orchestrator" },
        run
      )
    ).toBe(false);
  });
});
