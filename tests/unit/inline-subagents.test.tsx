import type { UIMessage } from "ai";
import type { ArcadiaSubagent } from "@/lib/arcadia/multitask/types";

import { afterEach, describe, expect, test } from "bun:test";
import { act, cleanup, fireEvent } from "@testing-library/react";

import { render } from "../helpers/render";

import {
  ActiveSubagentStrip,
  InlineSubagentActivity,
  revealSubagentActivity,
  subagentPreviewLine,
} from "@/components/chat/subagent-activity";
import { resolveOrganicToolVisualIdentity } from "@/components/chat/organic-tool-call-presence";
import {
  inlineSubagentDispatch,
  liveAgentForDispatch,
} from "@/lib/arcadia/multitask/inline-dispatches";
import { applyAssignedGoalsToRoster } from "@/lib/arcadia/multitask/apply-awareness";
import { mergeSubagentBoard } from "@/lib/arcadia/multitask/board-sync";
import { readGoalActivity } from "@/lib/llm/subagents/threads/activity";
import { researchToolParts } from "@/lib/llm/subagents/worker/research-tool-parts";
import { buildSubagentThreadSnapshot } from "@/lib/llm/subagents/threads/snapshot";
import {
  buildSubagentGoalMessage,
  buildSubagentReplyMessage,
} from "@/lib/llm/subagents/threads/messages";

import { ArcadiaMultitaskProvider } from "@/app/sandbox/arcadia/_components/multitask-provider";
import {
  ArcadiaMultitaskContext,
  type ArcadiaMultitaskValue,
} from "@/app/sandbox/arcadia/_components/multitask-context";
import { ChatThread } from "@/components/chat/chat-thread";
import { Conversation } from "@/components/third-party/ai-elements/conversation";

afterEach(cleanup);

const agent: ArcadiaSubagent = {
  id: "agent-coder",
  name: "Reed",
  role: "coder",
  blurb: "Implements the slice",
  goal: "Review keyboard navigation",
  progress: "Checking focus order",
  progressPct: 20,
  status: "working",
  milestones: [],
  voiceId: "coral",
  threadId: "child",
  latestGoalId: "goal-1",
};
const output = {
  success: true,
  agentId: agent.id,
  name: agent.name,
  goalId: "goal-1",
  threadId: "child",
  call: {
    brief: agent.goal,
    model: { id: "google/gemini-4-neon", name: "Gemini 4 Neon", named: false },
    effort: "low",
    tools: {
      allowlist: ["research_search"],
      effective: ["read_context_item", "research_search"],
      withheld: [],
      callable: true,
    },
    memories: [{ ref: "memory:m-42", added: "auto", chars: 24, text: "PRIVATE" }],
    cost: { estimatedInputTokens: 900, estimatedColdCostUsd: 0.01, ceilingUsd: 0.25 },
    reservation: {
      status: "reserved",
      ceilingUsd: 0.25,
      reservationId: "hold-secret",
      reservedUsd: 0.25,
    },
    omissions: [],
  },
};
const part = {
  type: "tool-dispatch_subagent",
  toolCallId: "call-1",
  state: "output-available",
  input: { brief: agent.goal },
  output,
} as UIMessage["parts"][number];
const dispatch = inlineSubagentDispatch(part)!;

describe("inline subagent assignments", () => {
  test("accepts static and dynamic completed dispatches, never previews, failures, or partial calls", () => {
    expect(dispatch.brief).toBe(agent.goal);
    expect(
      inlineSubagentDispatch({
        ...part,
        type: "dynamic-tool",
        toolName: "dispatch_subagent",
      } as UIMessage["parts"][number])?.goalId
    ).toBe("goal-1");
    for (const patch of [
      { output: { ...output, dryRun: true } },
      { output: { ...output, success: false } },
      { output: { success: true } },
      { output: null },
      { state: "input-available" },
      { state: "output-error", errorText: "Failed" },
      { type: "tool-worktable" },
    ]) {
      expect(
        inlineSubagentDispatch({ ...part, ...patch } as UIMessage["parts"][number])
      ).toBeNull();
    }
  });

  test("reusing the same specialist never assigns new progress to an older dispatch", () => {
    expect(liveAgentForDispatch(dispatch, [agent])).toBe(agent);
    expect(liveAgentForDispatch(dispatch, [{ ...agent, latestGoalId: "goal-2" }])).toBeUndefined();
    expect(liveAgentForDispatch(dispatch, [{ ...agent, latestGoalId: null }])).toBeUndefined();
    const [next] = applyAssignedGoalsToRoster(
      [agent],
      [{ agentId: agent.id, goalId: "goal-2", goal: "Review mobile", threadId: "child" }]
    );
    expect(next?.latestGoalId).toBe("goal-2");
    expect(next?.progress).not.toBe(agent.progress);
  });

  test("isolates recorded calls by thread and goal and refreshes unchanged statuses", () => {
    const source = { title: "Map", url: "https://example.org/map" };
    const reply = (goalId: string) =>
      buildSubagentReplyMessage({
        goalId,
        text: "Checked",
        modelId: "test-model",
        toolParts: researchToolParts([
          {
            toolResults: ["child", "other", "child"].map((threadId, i) => ({
              toolName: "research_search",
              toolCallId: goalId + i,
              input: { secret: true },
              output: {
                threadId,
                success: i !== 2,
                sources: [{ ...source, untrustedText: "private" }],
              },
            })),
          },
        ]),
      });
    const { calls } = readGoalActivity([reply("old"), reply("goal-1")], "child", "goal-1", "done");
    expect(calls.map((c) => [c.id, c.failed])).toEqual([
      ["goal-10", false],
      ["goal-12", true],
    ]);
    expect(calls[0]?.sources).toEqual([source]);
    expect(JSON.stringify(calls)).not.toContain("secret");
    const entry = {
      agentId: agent.id,
      threadId: "child",
      name: agent.name,
      role: agent.role,
      status: agent.status,
      statusAt: null,
      goal: agent.goal,
      latestGoalId: "goal-1",
      outcome: null,
    };
    const roster = mergeSubagentBoard([agent, { ...agent, id: "other" }], [entry]);
    const updated = mergeSubagentBoard(roster, [{ ...entry, calls }]);
    expect(updated[0]?.calls).toEqual(calls);
    expect(updated[1]?.calls).toBeUndefined();
    expect(
      applyAssignedGoalsToRoster(updated, [{ agentId: agent.id, goal: "Next", goalId: "next" }])[0]
        ?.calls
    ).toBeUndefined();
  });

  test("only the matching inline assignment discloses its recorded result", () => {
    const current = {
      ...agent,
      calls: [
        {
          id: "a",
          tool: "research_search",
          sources: [{ url: "https://example.org/map", title: "Map" }],
        },
      ],
    };
    const old = { ...dispatch, goalId: "old" };
    const app = render(
      <>
        <InlineSubagentActivity
          id="old"
          dispatch={old}
          agent={liveAgentForDispatch(old, [current])}
        />
        <InlineSubagentActivity
          id="current"
          dispatch={dispatch}
          agent={liveAgentForDispatch(dispatch, [current])}
        />
      </>
    );
    fireEvent.click(app.getByRole("button", { name: "1 source · Activity trace for Reed" }));
    fireEvent.click(app.getByRole("button", { name: "Result for Map" }));
    expect(app.getByRole("dialog").textContent).toContain("https://example.org/map");
  });

  test("assignment identity survives persisted snapshots and board refreshes", () => {
    const row = { threadId: "child", agentId: agent.id, status: "done", statusAt: null };
    const goal = buildSubagentGoalMessage({ goal: agent.goal, goalId: "goal-1" });
    const reply = buildSubagentReplyMessage({
      text: "Checked all focus targets",
      goalId: "goal-1",
      modelId: "test-model",
    });
    for (const messages of [[goal, reply], [reply]]) {
      const snapshot = buildSubagentThreadSnapshot(row, messages);
      expect(snapshot.latestGoalId).toBe("goal-1");
      const [merged] = mergeSubagentBoard(
        [agent],
        [{ ...snapshot, goal: snapshot.lastGoal, outcome: snapshot.lastOutcome }]
      );
      expect(merged?.latestGoalId).toBe("goal-1");
      expect(merged?.status).toBe("done");
    }
    const direct: UIMessage = {
      id: "direct",
      role: "user",
      parts: [{ type: "text", text: "New unrelated task" }],
    };
    expect(buildSubagentThreadSnapshot(row, [goal, reply, direct]).latestGoalId).toBeNull();
  });

  test("the strip reveals and focuses the row, then removes completed work without losing its result", () => {
    // jsdom has no scrollIntoView. Restore the own property exactly (or delete it): writing back
    // `undefined` would shadow the Element.prototype stub other suites install.
    const originalScroll = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");
    HTMLElement.prototype.scrollIntoView = () => {};
    try {
      function Fixture({ current }: { current: ArcadiaSubagent }) {
        return (
          <>
            <ActiveSubagentStrip
              agents={[current]}
              onReveal={() => revealSubagentActivity("activity-row")}
            />
            <InlineSubagentActivity id="activity-row" dispatch={dispatch} agent={current} />
          </>
        );
      }
      const app = render(<Fixture current={agent} />);
      const details = app.container.querySelector("details")!;
      expect(details.open).toBe(false);
      fireEvent.click(app.getByRole("button", { name: "Show Reed: Working" }));
      expect(details.open).toBe(true);
      expect(document.activeElement).toBe(details.querySelector("summary"));
      app.rerender(
        <Fixture current={{ ...agent, status: "done", progress: "All focus targets checked" }} />
      );
      expect(app.queryByRole("navigation", { name: "Active subagents" })).toBeNull();
      expect(details.open).toBe(true);
      expect(app.getByText("Reported")).toBeTruthy();
      expect(app.getAllByText("All focus targets checked").length).toBeGreaterThan(0);
      expect(app.getByRole("link", { name: "Open conversation" }).getAttribute("href")).toBe(
        "/sandbox/arcadia/child"
      );
      expect(app.getByText(/Gemini 4 Neon · effort low · 2 tools · 1 memory · held/)).toBeTruthy();
      expect(app.queryByText("hold-secret")).toBeNull();
      expect(app.queryByText("PRIVATE")).toBeNull();
    } finally {
      if (originalScroll) {
        Object.defineProperty(HTMLElement.prototype, "scrollIntoView", originalScroll);
      } else {
        delete (HTMLElement.prototype as { scrollIntoView?: unknown }).scrollIntoView;
      }
    }
  });

  test("blocked work stays visible, idle roster slots do not, and historical rows do not claim completion", () => {
    const app = render(
      <>
        <ActiveSubagentStrip
          agents={[
            { ...agent, status: "blocked" },
            { ...agent, id: "unused", name: "Unused", status: "idle" },
          ]}
          onReveal={() => {}}
        />
        <InlineSubagentActivity id="older-row" dispatch={dispatch} />
      </>
    );
    expect(app.getByRole("button", { name: "Show Reed: Needs attention" })).toBeTruthy();
    expect(app.queryByText("Unused")).toBeNull();
    expect(app.getByText("Sent")).toBeTruthy();
    expect(app.queryByText("Done")).toBeNull();
  });
});

describe("subagents inside the conversation", () => {
  function threadWithBoard(current: ArcadiaSubagent, messages: UIMessage[]) {
    const board = {
      orchestratorThreadId: "parent",
      agents: [current],
      refreshBoard: () => {},
    } as ArcadiaMultitaskValue;

    return (
      <ArcadiaMultitaskContext.Provider value={board}>
        <Conversation>
          <ChatThread chatId="parent" messages={messages} showActions={false} />
        </Conversation>
      </ArcadiaMultitaskContext.Provider>
    );
  }

  const later: UIMessage = {
    id: "unrelated",
    role: "assistant",
    parts: [{ type: "text", text: "A later answer" }],
  };

  test("a saved thread cannot attach a completed report to another turn or goal", () => {
    const done = { ...agent, status: "done" as const, progress: "Navigation checked" };
    const assigned: UIMessage = { id: "assignment", role: "assistant", parts: [part] };
    const app = render(threadWithBoard(done, [later]));
    expect(app.container.querySelector("details")).toBeNull();
    expect(app.queryByText("Reported")).toBeNull();

    app.rerender(threadWithBoard(done, [assigned, later]));
    expect(app.getAllByText("Reported")).toHaveLength(1);
    expect(app.container.querySelector("summary")?.textContent).toContain(done.progress);
    expect(app.container.querySelector('[aria-label="Subagent activity"]')).toBeNull();

    app.rerender(threadWithBoard({ ...done, latestGoalId: "different" }, [assigned, later]));
    expect(app.getByText("Sent")).toBeTruthy();
    expect(app.queryByText("Reported")).toBeNull();
    expect(app.queryByText(done.progress)).toBeNull();
    app.rerender(threadWithBoard({ ...done, status: "idle" }, [later]));
    expect(app.container.querySelector("details")).toBeNull();
  });

  test("work without a loaded dispatch keeps its active and recovery controls", () => {
    const app = render(threadWithBoard(agent, [later]));
    expect(app.getByRole("button", { name: "Show Reed: Working" })).toBeTruthy();
    expect(app.container.querySelector("summary")?.textContent).toContain(agent.name);
    app.rerender(threadWithBoard({ ...agent, status: "blocked", resumable: true }, [later]));
    expect(app.getByRole("button", { name: "Show Reed: Needs attention" })).toBeTruthy();
    expect(app.getByRole("button", { name: "Resume Reed" })).toBeTruthy();

    for (const status of ["idle", "done"] as const) {
      app.rerender(threadWithBoard({ ...agent, status, resumable: true }, [later]));
      expect(app.queryByRole("navigation", { name: "Active subagents" })).toBeNull();
      expect(app.container.querySelector("summary")?.textContent).toContain("Earlier assignment");
      expect(app.container.querySelector("summary")?.textContent).toContain(agent.goal);
      expect(app.container.querySelector("summary")?.textContent).not.toContain(agent.progress);
      expect(app.container.querySelector('[aria-label="Resume Reed"]')).toBeTruthy();
      if (status === "done") expect(app.getByText("Reported").closest("details")?.open).toBe(false);
    }
  });

  test.each(["parent", "child", "unrelated"])(
    "only the owning orchestrator renders live rows (%s)",
    async (chatId) => {
      const originalFetch = globalThis.fetch;
      const originalVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState");
      Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
      globalThis.fetch = Object.assign(
        async () =>
          Response.json({
            enabled: false,
            activeStreamId: null,
            subagents: [{ ...agent, agentId: agent.id, statusAt: null, outcome: null }],
          }),
        { preconnect: originalFetch.preconnect }
      );
      try {
        let app!: ReturnType<typeof render>;
        await act(async () => {
          app = render(
            <ArcadiaMultitaskProvider
              threadId={chatId === "child" ? "child" : "parent"}
              orchestratorThreadId="parent"
              viewingSubagentId={chatId === "child" ? agent.id : undefined}
              initialHasSubagentThreads
            >
              <Conversation>
                <ChatThread
                  chatId={chatId}
                  messages={[
                    {
                      id: "dispatch-message",
                      role: "assistant",
                      metadata: { activityDurationsMs: { 0: 8_000, 1: 12_000 } },
                      parts: [
                        { type: "reasoning", text: "Prepare the assignment." },
                        part,
                        { type: "reasoning", text: "Check the assignment." },
                      ],
                    },
                  ]}
                  showActions={false}
                />
              </Conversation>
            </ArcadiaMultitaskProvider>
          );
        });
        // Replacing the dispatch chip with its own row must preserve the timing boundary.
        expect(app.getByRole("button", { name: "Thought for 20s" })).toBeTruthy();
        if (chatId === "parent") {
          const strip = app.getByRole("navigation", { name: "Active subagents" });
          expect(strip.closest(".conversation-scroll")).toBeNull();
          const details = app.container.querySelector("details");
          expect(details?.closest(".conversation-scroll")).toBeTruthy();
          // Owning orchestrator replaces the tool chip with InlineSubagentActivity.
          expect(
            app.container.querySelector('[data-organic-tool-presence="dispatch_subagent"]')
          ).toBeNull();
          expect(app.getByRole("link", { name: "Open conversation" })).toBeTruthy();
        } else {
          expect(app.queryByRole("navigation", { name: "Active subagents" })).toBeNull();
          // Non-owning views keep the OrganicToolCallPresence chip (tool name is not visible text).
          const presence = app.container.querySelector(
            '[data-organic-tool-presence="dispatch_subagent"]'
          );
          expect(presence).toBeTruthy();
          expect(presence?.getAttribute("data-tool-state")).toBe("complete");
        }
      } finally {
        cleanup();
        globalThis.fetch = originalFetch;
        if (originalVisibility)
          Object.defineProperty(document, "visibilityState", originalVisibility);
        else Reflect.deleteProperty(document, "visibilityState");
      }
    }
  );
});

describe("no duplicate or misleading dispatch cards", () => {
  test("a dry run renders nothing; a real dispatch still renders where no row replaces it", () => {
    const dryRun = {
      ...part,
      toolCallId: "call-dry",
      output: { ...output, dryRun: true },
    } as UIMessage["parts"][number];
    const app = render(
      <Conversation>
        <ChatThread
          chatId="unrelated"
          messages={[{ id: "m", role: "assistant", parts: [dryRun, part] }]}
          showActions={false}
        />
      </Conversation>
    );

    expect(
      app.container.querySelectorAll('[data-organic-tool-presence="dispatch_subagent"]')
    ).toHaveLength(1);
  });

  test("refused and sized dispatches are never titled Dispatched", () => {
    const refused = resolveOrganicToolVisualIdentity(
      "dispatch_subagent",
      { brief: "x" },
      { success: false, agentId: agent.id, name: "Reed", error: "Reed is busy." }
    );
    const sized = resolveOrganicToolVisualIdentity(
      "dispatch_subagent",
      { brief: "x" },
      { ...output, dryRun: true }
    );

    expect(refused.completedTitle).toBe("Couldn't dispatch to Reed");
    expect(refused.subtitle).toBe("Reed is busy.");
    expect(sized.completedTitle).toBe("Sized a brief for Reed");
  });

  test("the row previews a markdown result as one plain line", () => {
    const result = "# Implementation plan: COA-590 child\n\n**Parent:** COA-590 (explore)";

    expect(subagentPreviewLine(result)).toBe("Implementation plan: COA-590 child");
    expect(subagentPreviewLine("---\n\n**Status:** draft")).toBe("Status: draft");

    const app = render(
      <InlineSubagentActivity
        id="row"
        dispatch={dispatch}
        agent={{ ...agent, status: "done", progress: result }}
      />
    );
    const summary = app.container.querySelector("summary")!;

    expect(summary.textContent).toContain("Implementation plan: COA-590 child");
    expect(summary.textContent).not.toContain("#");
    expect(summary.textContent).not.toContain("**");
  });
});
