import type { SubagentActivityRecord } from "@/lib/llm/subagents/threads/activity-record";
import type { SavedSubagentWork } from "@/lib/llm/subagents/threads/saved-work";
import type { StoppedRunDeps } from "@/lib/llm/subagents/threads/stopped-run";
import type { MessageSendQueueRow } from "@/lib/schemas/message-send-queue";
import type { UIMessage } from "ai";

import { afterAll, afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";

import { callsTool, installClaudeGateway, says } from "../helpers/claude-gateway";
import { mockAllowedWorkerBudget } from "../helpers/llm-budget";
import { runAssignment } from "../helpers/subagent-run";

import { moveSubagentThreadStatus } from "@/data/supabase/subagent-threads";
import { mergeSubagentBoard } from "@/lib/arcadia/multitask/board-sync";
import { createActivityRecorder } from "@/lib/llm/subagents/threads/activity-record";
import { readSubagentContext } from "@/lib/llm/subagents/threads/context-items";
import { SUBAGENT_FINISH_REASONS } from "@/lib/llm/subagents/threads/finish-reason";
import {
  buildSubagentGoalMessage,
  buildSubagentReplyMessage,
  type SubagentGoalMessageMetadata,
  type SubagentReplyMessageMetadata,
} from "@/lib/llm/subagents/threads/messages";
import { buildSubagentResumeMessage, readSubagentStop } from "@/lib/llm/subagents/threads/resume";
import {
  createWorkCollector,
  SAVED_WORK_MAX_CHARS,
  withSavedWork,
} from "@/lib/llm/subagents/threads/saved-work";
import { buildSubagentThreadSnapshot } from "@/lib/llm/subagents/threads/snapshot";
import {
  dismissStoppedSubagent,
  resumeStoppedSubagent,
} from "@/lib/llm/subagents/threads/stopped-run";
import { createStoppedRunDeps } from "@/lib/llm/subagents/threads/stopped-run-deps";
import { SUBAGENT_RUN_STALE_MS } from "@/lib/llm/subagents/threads/status";
import { assignmentAccess } from "@/lib/llm/subagents/worker/tool-access";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

const NOW = Date.parse("2026-12-28T12:00:00.000Z");
const at = (ago: number) => new Date(NOW - ago).toISOString();
const goal = buildSubagentGoalMessage({
  goal: "Compare the options.",
  goalId: "goal",
  id: "goal",
  access: "write",
});
const reply = (args: Partial<Parameters<typeof buildSubagentReplyMessage>[0]> = {}) =>
  buildSubagentReplyMessage({
    text: "Findings.",
    goalId: "goal",
    modelId: "m",
    id: "reply",
    ...args,
  });
const stopped = reply({ failed: true, finishReason: "cost_limit" });

describe("reading why a subagent stopped", () => {
  test("every limit offers Resume; a finished run and a pending approval do not", () => {
    for (const finishReason of SUBAGENT_FINISH_REASONS) {
      const stop = readSubagentStop("blocked", [goal, reply({ failed: true, finishReason })]);

      expect(stop.resumable).toBe(!["completed", "needs_approval"].includes(finishReason));
      expect(stop.cause === null).toBe(finishReason === "completed");
    }
  });

  test("a run that reported early at a limit can carry on", () => {
    expect(readSubagentStop("done", [goal, reply({ finishReason: "step_limit" })])).toEqual({
      goalId: "goal",
      cause: "it used every step it is allowed in one run",
      resumable: true,
    });
  });

  test("a killed run is read from the assignment nobody answered", () => {
    expect(readSubagentStop("blocked", [goal])).toMatchObject({ goalId: "goal", resumable: true });
  });

  test("working, plain replies and the user's own chat offer nothing", () => {
    const own: UIMessage = { id: "u", role: "user", parts: [{ type: "text", text: "Hi" }] };

    for (const [status, messages] of [
      ["working", [goal, stopped]],
      ["done", [goal, reply()]],
      ["blocked", [goal, stopped, own]],
      ["idle", []],
    ] as const)
      expect(readSubagentStop(status, messages).resumable).toBe(false);
  });
});

describe("the continuation message", () => {
  test("keeps the goal, access and read-only limit, and repeats the brief", () => {
    const original = buildSubagentGoalMessage({
      goal: "Compare the options.",
      goalId: "goal",
      id: "goal",
      access: "read",
      ergonReadOnly: true,
      context: "Attached notes.",
      subagentContext: { version: 1, items: [], history: { mode: "fresh", messageIds: [] } },
    });
    const message = buildSubagentResumeMessage({
      id: "next",
      original,
      recent: [reply({ goalId: "older", id: "older" }), original, stopped],
      cause: "it ran out of time",
    });
    const text = JSON.stringify(message.parts);

    expect(message.metadata).toMatchObject({
      goalId: "goal",
      ergonReadOnly: true,
      resumed: true,
      brief: "Compare the options.",
    });
    expect(assignmentAccess(message)).toBe("read");
    // A fresh assignment stays fresh: only its own turns come back.
    expect(readSubagentContext(message)?.history).toEqual({
      mode: "continue",
      messageIds: ["goal", "reply"],
    });
    expect(text).toContain("Compare the options.");
    expect(text).toContain("it ran out of time");
    expect(text).not.toContain("Attached notes.");
  });
});

describe("saved tool work", () => {
  const event = (id: string, input: unknown = {}) => ({
    toolCall: { toolCallId: id, toolName: "web_search", input },
  });

  test("keeps results, failures and calls that never answered", () => {
    const work = createWorkCollector();

    work.onToolExecutionStart(event("a", { query: "one" }));
    work.onToolExecutionEnd({
      ...event("a"),
      toolOutput: { type: "tool-result", output: { found: 1 } },
    });
    work.onToolExecutionStart(event("b"));
    work.onToolExecutionEnd({
      ...event("b"),
      toolOutput: { type: "tool-error", error: new Error("Timed out") },
    });
    work.onToolExecutionStart(event("c"));

    expect(work.saved()).toEqual({
      earlierCalls: 0,
      calls: [
        { id: "a", tool: "web_search", input: { query: "one" }, output: '{"found":1}' },
        { id: "b", tool: "web_search", input: {}, failed: true, output: "Timed out" },
        { id: "c", tool: "web_search", input: {} },
      ],
    });
  });

  test("stays bounded, keeps the newest result longest, and never throws in a hook", () => {
    const work = createWorkCollector();
    const circular: Record<string, unknown> = {};

    circular.self = circular;
    for (let i = 0; i < 200; i += 1) {
      work.onToolExecutionStart(event(`c${i}`, i === 199 ? circular : { i }));
      work.onToolExecutionEnd({
        ...event(`c${i}`),
        toolOutput: { type: "tool-result", output: "x".repeat(20_000) },
      });
    }
    const saved = work.saved()!;

    expect(JSON.stringify(saved.calls.slice(0, -1)).length).toBeLessThan(SAVED_WORK_MAX_CHARS);
    expect(saved.calls.at(-1)!.output).toHaveLength(20_000);
    expect(saved.earlierCalls + saved.calls.length).toBe(200);
  });

  test("returns to the history once per call, for this assignment only", () => {
    const work: SavedSubagentWork = {
      earlierCalls: 0,
      calls: [
        { id: "call-0", tool: "web_search", input: {}, output: "Alpha." },
        { id: "call-1", tool: "web_search", input: {} },
      ],
    };
    const preview = {
      type: "dynamic-tool",
      toolName: "web_search",
      toolCallId: "call-0",
      state: "output-available",
      input: {},
      output: "Short preview",
    } as UIMessage["parts"][number];
    const history = withSavedWork(
      [
        reply({ work, toolParts: [preview], id: "one" }),
        reply({ work, id: "two" }),
        reply({ work, goalId: "older", id: "three" }),
      ],
      "goal"
    );
    const calls = history.flatMap(({ parts }) =>
      parts.flatMap((part) => (part.type === "dynamic-tool" ? [part] : []))
    );

    expect(calls.map(({ toolCallId }) => toolCallId)).toEqual([
      "call-0",
      "call-1",
      "call-0-2",
      "call-1-2",
    ]);
    expect(JSON.stringify(calls[0])).toContain("Alpha.");
    expect(JSON.stringify(calls[1])).toContain("No result was recorded");
    expect(JSON.stringify(history)).not.toContain("Short preview");
  });
});

describe("a resumed run", () => {
  const restoreBudget = mockAllowedWorkerBudget();
  let gateway: ReturnType<typeof installClaudeGateway>;

  beforeEach(() => {
    gateway = installClaudeGateway("structure");
  });
  afterEach(() => gateway.restore());
  afterAll(() => restoreBudget());

  const resume = (work: SavedSubagentWork, finishReason: "input_limit" | "cost_limit") => {
    const original = buildSubagentGoalMessage({
      goal: "Compare the options.",
      goalId: "goal",
      id: "goal",
      subagentContext: {
        version: 1,
        items: [
          {
            kind: "note",
            itemId: "item-0",
            label: null,
            sourceMessageId: null,
            agentId: null,
            text: "Original note.",
          },
        ],
        history: { mode: "continue", messageIds: [] },
      },
    });
    const history = [original, reply({ failed: true, finishReason, work })];

    return runAssignment({
      history,
      assignment: buildSubagentResumeMessage({
        id: "next",
        original,
        recent: history,
        cause: "its context no longer fit the input limit",
      }),
    });
  };

  test("starts with the earlier results, the brief and its tools", async () => {
    gateway.script.push([says("Finished report.")]);
    const run = await resume(
      {
        earlierCalls: 0,
        calls: [
          {
            id: "c0",
            tool: "read_context_item",
            input: { itemId: "item-0" },
            output: "Alpha evidence.",
          },
        ],
      },
      "cost_limit"
    );
    const first = gateway.requests[0]!;

    expect(run).toMatchObject({ text: "Finished report.", failed: false });
    expect(JSON.stringify(first.prompt)).toContain("Alpha evidence.");
    expect(JSON.stringify(first.prompt.at(-1))).toContain("Compare the options.");
    expect(first.tools?.length).toBeGreaterThan(0);
    expect(first.toolChoice).toEqual({ type: "auto" });
  });

  test("too much earlier work is shortened first, so tools stay available", async () => {
    // Digits tokenize densely, which puts this well past the resume budget.
    const big = Array.from({ length: 11_000 }, (_, index) => index * 7_919).join(" ");

    gateway.script.push([says("Finished report.")]);
    const run = await resume(
      {
        earlierCalls: 0,
        calls: [0, 1].map((i) => ({
          id: `c${i}`,
          tool: "read_context_item",
          input: { itemId: "item-0" },
          output: big,
        })),
      },
      "input_limit"
    );
    const first = gateway.requests[0]!;

    expect(run.failed).toBe(false);
    expect(JSON.stringify(first.prompt)).toContain("compacted to stay within the token budget");
    expect(JSON.stringify(first.prompt.at(-1))).toContain("Compare the options.");
    expect(first.toolChoice).toEqual({ type: "auto" });
  });

  test("a run that stops saves what its tools returned; one that finishes does not", async () => {
    const items = ["Alpha evidence."];
    const read = () => callsTool("read_context_item", { itemId: "item-0" });
    const workOf = (messages: UIMessage[]) =>
      (messages.at(-1)!.metadata as SubagentReplyMessageMetadata).work;

    gateway.script.push([read()], [says("Finished report.")]);
    expect(workOf((await runAssignment({ items })).saved)).toBeUndefined();

    const failed = await runAssignment({
      items,
      generate: async ({ toolHooks }) => {
        const toolCall = {
          toolCallId: "c0",
          toolName: "read_context_item",
          input: { itemId: "item-0" },
        };

        toolHooks!.onToolExecutionStart({ toolCall });
        toolHooks!.onToolExecutionEnd({
          toolCall,
          toolOutput: { type: "tool-result", output: "Alpha evidence." },
        });
        throw new Error("model stopped");
      },
    });

    expect(workOf(failed.saved)?.calls).toMatchObject([{ id: "c0", output: "Alpha evidence." }]);
  });

  test("the activity trace carries on from the stopped run", async () => {
    let last: SubagentActivityRecord | undefined;
    const recorder = createActivityRecorder({
      goalId: "goal",
      previous: {
        goalId: "goal",
        earlierCalls: 3,
        calls: [{ id: "a", tool: "web_search", pending: true, sources: [] }],
      },
      save: async (record) => {
        last = record;

        return true;
      },
    });

    recorder.onToolExecutionStart({
      toolCall: { toolCallId: "b", toolName: "web_search", input: {} },
    });
    await recorder.flush();
    expect(last).toMatchObject({
      earlierCalls: 3,
      calls: [
        { id: "a", unfinished: true },
        { id: "b", pending: true },
      ],
    });
    expect(last!.calls[0]!.pending).toBeUndefined();
  });
});

/** One subagent thread and its queue in memory, with the same compare-and-set rule as the row. */
function board(
  options: {
    status?: string;
    statusAt?: string;
    messages?: UIMessage[];
    open?: Partial<MessageSendQueueRow>[];
    item?: Partial<MessageSendQueueRow> | null;
    enqueueFails?: boolean;
  } = {}
) {
  const row = { status: options.status ?? "blocked", statusAt: options.statusAt ?? at(1_000) };
  const messages = [...(options.messages ?? [goal, stopped])];
  const queued: Parameters<StoppedRunDeps["enqueue"]>[0][] = [];
  const log: string[] = [];
  let moves = 0;
  const deps: StoppedRunDeps = {
    get observedStatusAt() {
      return Date.parse(row.statusAt);
    },
    loadRow: async () => ({ threadId: "child", agentId: "agent-coder", ...row }),
    loadMessages: async () => [...messages],
    loadMessage: async (id) => messages.find((message) => message.id === id) ?? null,
    moveStatus: async (from, to) => {
      if (from.status !== row.status || from.statusAt !== row.statusAt) return null;
      row.status = to;
      row.statusAt = at(-(moves += 1));

      return row.statusAt;
    },
    appendMessage: async (message) => {
      messages.push(message);

      return true;
    },
    listOpenItems: async () => (options.open ?? []) as MessageSendQueueRow[],
    loadItem: async () =>
      options.item === null
        ? null
        : ({
            payload: {
              zeroDataRetention: true,
              subagentRun: {
                goalId: "goal",
                agentId: "agent-coder",
                orchestratorId: "parent",
                assignedAt: 1,
                modelId: "m",
                effort: "low",
                tools: ["web_search"],
                reservationId: "hold",
              },
            },
            ...options.item,
          } as MessageSendQueueRow),
    enqueue: async (item) => {
      if (options.enqueueFails) return false;
      queued.push(item);

      return true;
    },
    clearDeadRun: async () => {
      log.push("cleared");
    },
  };

  return { deps, row, messages, queued, log };
}
const newId = () => "next";

describe("dismissing", () => {
  test("clears the status, keeps the option to resume, and survives a second click", async () => {
    const { deps, row, messages } = board();

    expect(await dismissStoppedSubagent(deps, NOW)).toEqual({ ok: true });
    expect(row.status).toBe("idle");
    expect(await dismissStoppedSubagent(deps, NOW)).toEqual({ ok: true });
    expect(readSubagentStop("idle", messages).resumable).toBe(true);
  });

  test("clears a run that was killed and never said so", async () => {
    const { deps, row } = board({ status: "working", statusAt: at(SUBAGENT_RUN_STALE_MS + 1) });

    expect(await dismissStoppedSubagent(deps, NOW)).toEqual({ ok: true });
    expect(row.status).toBe("idle");
  });

  test("never touches a run that is under way or has just started", async () => {
    const live = board({ status: "working" });

    expect(await dismissStoppedSubagent(live.deps, NOW)).toMatchObject({ ok: false, status: 409 });
    const raced = board();
    const observed = { ...raced.deps };
    const stale = await observed.loadRow();

    raced.row.status = "working";
    raced.row.statusAt = "new-run";
    expect(
      await dismissStoppedSubagent({ ...observed, loadRow: async () => stale }, NOW)
    ).toMatchObject({ ok: false, status: 409 });
    expect(raced.row).toEqual({ status: "working", statusAt: "new-run" });
  });

  test("an older board cannot clear or restart a different stop", async () => {
    const { deps, row, queued, messages } = board();
    const previous = { ...deps, observedStatusAt: Date.parse(row.statusAt) };

    row.statusAt = at(1);
    expect(await dismissStoppedSubagent(previous, NOW)).toMatchObject({ status: 409 });
    expect(await resumeStoppedSubagent(previous, { newId, now: NOW })).toMatchObject({
      status: 409,
    });
    expect(row.status).toBe("blocked");
    expect(messages).toHaveLength(2);
    expect(queued).toHaveLength(0);
  });

  test("the reason is still on the board after a reload", () => {
    const row = { threadId: "child", agentId: "agent-coder", status: "idle", statusAt: at(0) };
    const messages = [goal, reply({ text: "I couldn't finish this.", failed: true })];
    const snapshot = buildSubagentThreadSnapshot(row, messages, NOW);
    const [agent] = mergeSubagentBoard(
      [],
      [{ ...snapshot, goal: snapshot.lastGoal, outcome: snapshot.lastOutcome, resumable: true }]
    );

    expect(agent).toMatchObject({
      status: "idle",
      progress: "I couldn't finish this.",
      resumable: true,
    });
  });
});

describe("resuming", () => {
  test("queues one run of the same assignment, however often it is clicked", async () => {
    const { deps, row, messages, queued, log } = board();
    const results = await Promise.all([
      resumeStoppedSubagent(deps, { newId, now: NOW }),
      resumeStoppedSubagent(deps, { newId, now: NOW }),
    ]);

    expect(results.filter(({ ok }) => ok)).toHaveLength(1);
    expect(row.status).toBe("working");
    expect(messages.at(-1)!.id).toBe("next");
    // Same model, tools, effort and privacy; the settled spend hold is not carried over.
    expect(queued).toEqual([
      {
        id: "next",
        zeroDataRetention: true,
        subagentRun: {
          goalId: "goal",
          agentId: "agent-coder",
          orchestratorId: "parent",
          assignedAt: NOW,
          modelId: "m",
          effort: "low",
          tools: ["web_search"],
          messageId: "next",
        },
      },
    ]);
    expect(log).toEqual([]);
  });

  test("the row the assignment already has goes live again", async () => {
    const { deps, messages } = board();

    await resumeStoppedSubagent(deps, { newId, now: NOW });
    const row = { threadId: "child", agentId: "agent-coder", status: "working", statusAt: at(0) };
    const snapshot = buildSubagentThreadSnapshot(row, messages, NOW);

    expect(snapshot).toMatchObject({ latestGoalId: "goal", lastGoal: "Compare the options." });
    expect((messages.at(-1)!.metadata as SubagentGoalMessageMetadata).access).toBe("write");
  });

  test("a killed run is cleared away before its assignment is queued again", async () => {
    const { deps, queued, log } = board({
      status: "working",
      statusAt: at(SUBAGENT_RUN_STALE_MS + 1),
      messages: [goal],
      open: [{ status: "dispatching", payload: { subagentRun: {} as never } }],
    });

    expect(await resumeStoppedSubagent(deps, { newId, now: NOW })).toEqual({ ok: true });
    expect(log).toEqual(["cleared"]);
    expect(queued).toHaveLength(1);
  });

  test("dismiss then resume frees the previous run even after the row became idle", async () => {
    const { deps, log, queued, row } = board({
      status: "working",
      statusAt: at(SUBAGENT_RUN_STALE_MS + 1),
      messages: [goal],
      open: [
        {
          id: "killed",
          status: "dispatching",
          dispatched_at: at(SUBAGENT_RUN_STALE_MS + 1),
          payload: { subagentRun: {} as never },
        },
      ],
    });

    expect(await dismissStoppedSubagent(deps, NOW)).toEqual({ ok: true });
    expect(row.status).toBe("idle");
    expect(await resumeStoppedSubagent(deps, { newId, now: NOW })).toEqual({ ok: true });
    expect(log).toEqual(["cleared"]);
    expect(queued).toHaveLength(1);
  });

  test("never clears a fresh dispatch on a stale thread or queues a duplicate", async () => {
    const { deps, queued, log } = board({
      status: "working",
      statusAt: at(SUBAGENT_RUN_STALE_MS + 1),
      messages: [goal],
      open: [
        { status: "dispatching", dispatched_at: at(1), payload: { subagentRun: {} as never } },
      ],
    });

    expect(await resumeStoppedSubagent(deps, { newId, now: NOW })).toMatchObject({ status: 409 });
    expect(log).toEqual([]);
    expect(queued).toHaveLength(0);
  });

  test("an assignment still waiting for a slot is tried again, not queued twice", async () => {
    const { deps, row, queued, messages } = board({
      status: "working",
      statusAt: at(SUBAGENT_RUN_STALE_MS + 1),
      open: [{ status: "blocked_streaming", payload: { subagentRun: {} as never } }],
    });

    expect(await resumeStoppedSubagent(deps, { newId, now: NOW })).toEqual({ ok: true });
    expect(row.status).toBe("working");
    expect(queued).toEqual([]);
    expect(messages).toHaveLength(2);
  });

  test("a waiting assignment behind a killed run is freed without a second copy", async () => {
    const { deps, log, queued, messages } = board({
      status: "idle",
      open: [
        {
          status: "dispatching",
          dispatched_at: at(SUBAGENT_RUN_STALE_MS + 1),
          payload: { subagentRun: {} as never },
        },
        { status: "blocked_streaming", payload: { subagentRun: {} as never } },
      ],
    });

    expect(await resumeStoppedSubagent(deps, { newId, now: NOW })).toEqual({ ok: true });
    expect(log).toEqual(["cleared"]);
    expect(queued).toEqual([]);
    expect(messages).toHaveLength(2);
  });

  test("if freeing the run fails the row stays resumable and nothing is repeated", async () => {
    const { deps, row, messages, queued } = board({
      status: "idle",
      messages: [goal],
      open: [
        {
          status: "dispatching",
          dispatched_at: at(SUBAGENT_RUN_STALE_MS + 1),
          payload: { subagentRun: {} as never },
        },
      ],
    });

    deps.clearDeadRun = async () => {
      throw new Error("lease unavailable");
    };
    expect(await resumeStoppedSubagent(deps, { newId, now: NOW })).toMatchObject({ status: 503 });
    expect(row.status).toBe("idle");
    expect(messages).toEqual([goal]);
    expect(queued).toEqual([]);
  });

  test("a failure to queue leaves it stopped and resumable", async () => {
    const { deps, row, messages } = board({ enqueueFails: true });

    expect(await resumeStoppedSubagent(deps, { newId, now: NOW })).toMatchObject({
      ok: false,
      status: 503,
    });
    expect(row.status).toBe("blocked");
    expect(readSubagentStop("blocked", messages).resumable).toBe(true);
  });

  test("refuses finished, running and unrecoverable work without changing it", async () => {
    for (const fixture of [
      board({ status: "done", messages: [goal, reply()] }),
      board({ status: "working" }),
      board({ item: null }),
    ]) {
      const before = { ...fixture.row };

      expect(await resumeStoppedSubagent(fixture.deps, { newId, now: NOW })).toMatchObject({
        ok: false,
        status: 409,
      });
      expect(fixture.row).toEqual(before);
      expect(fixture.queued).toEqual([]);
    }
  });
});

describe("what reaches the database", () => {
  type Row = Record<string, unknown>;
  let tables: Record<string, Row[]>;
  let from: ReturnType<typeof spyOn>;

  beforeEach(() => {
    // Just enough of the query builder: filters, then a read, an update or a delete.
    from = spyOn(supabaseAdmin, "from").mockImplementation(((name: string) => {
      const filters: ((row: Row) => boolean)[] = [];
      let change: Row | "delete" | null = null;
      const run = () => {
        const hits = (tables[name] ?? []).filter((row) => filters.every((keep) => keep(row)));

        if (change === "delete") tables[name] = tables[name]!.filter((row) => !hits.includes(row));
        else if (change) for (const row of hits) Object.assign(row, change);

        return { data: hits, error: null };
      };
      const where = (keep: (row: Row) => boolean) => {
        filters.push(keep);

        return query;
      };
      const query = {
        select: () => query,
        order: () => query,
        limit: () => query,
        update: (values: Row) => {
          change = values;

          return query;
        },
        delete: () => {
          change = "delete";

          return query;
        },
        eq: (column: string, value: unknown) => where((row) => row[column] === value),
        is: (column: string, value: unknown) => where((row) => (row[column] ?? null) === value),
        lte: (column: string, value: string) => where((row) => String(row[column]) <= value),
        in: (column: string, values: unknown[]) => where((row) => values.includes(row[column])),
        maybeSingle: async () => ({ data: run().data[0] ?? null, error: null }),
        then: (resolve: (result: unknown) => unknown) => Promise.resolve(run()).then(resolve),
      };

      return query;
    }) as never);
  });
  afterEach(() => from.mockRestore());

  test("a status moves only from what the caller read, and only for its owner", async () => {
    tables = {
      threads: [
        { id: "child", owner_id: "owner", subagent_status: "blocked", subagent_status_at: "t1" },
      ],
    };
    const move = (ownerId: string, status: string | null, statusAt: string | null) =>
      moveSubagentThreadStatus({
        threadId: "child",
        ownerId,
        from: { status, statusAt },
        to: "idle",
      });

    expect(await move("owner", "blocked", "t0")).toBeNull();
    expect(await move("owner", "working", "t1")).toBeNull();
    expect(await move("owner", "blocked", null)).toBeNull();
    expect(await move("someone-else", "blocked", "t1")).toBeNull();
    expect(tables.threads![0]!.subagent_status).toBe("blocked");
    expect(await move("owner", "blocked", "t1")).toBeString();
    expect(tables.threads![0]!.subagent_status).toBe("idle");
  });

  test("a lease acquired after the snapshot is never released", async () => {
    const fresh = {
      owner_id: "owner",
      thread_id: "child",
      kind: "subagent",
      expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
    };
    const deps = createStoppedRunDeps({
      ownerId: "owner",
      orchestratorThreadId: "parent",
      threadId: "child",
      observedStatusAt: NOW,
    });

    tables = {
      threads: [{ id: "child", owner_id: "owner", active_stream_id: "queue:live" }],
      message_send_queue: [
        {
          id: "dead",
          owner_id: "owner",
          thread_id: "child",
          status: "dispatching",
          payload: { subagentRun: {} },
        },
      ],
      chat_stream_leases: [fresh],
    };
    await deps.clearDeadRun(await deps.listOpenItems());
    expect(tables.chat_stream_leases).toEqual([fresh]);
    expect(tables.threads![0]!.active_stream_id).toBe("queue:live");
  });

  test.each([
    ["its own stream marker", "queue:dead", null],
    ["not a chat the user started since", "queue:chat", "queue:chat"],
  ])("clearing a killed run frees its item, its lease and %s", async (_, marker, left) => {
    const item = { owner_id: "owner", thread_id: "child", status: "dispatching" };

    tables = {
      threads: [{ id: "child", owner_id: "owner", active_stream_id: marker }],
      message_send_queue: [
        { ...item, id: "dead", payload: { subagentRun: {} } },
        { ...item, id: "chat", payload: {} },
      ],
      chat_stream_leases: [
        {
          owner_id: "owner",
          thread_id: "child",
          kind: "subagent",
          expires_at: new Date(Date.now() + 3 * 60_000).toISOString(),
        },
        { owner_id: "owner", thread_id: "child", kind: "chat" },
        { owner_id: "owner", thread_id: "sibling", kind: "subagent" },
      ],
    };
    const deps = createStoppedRunDeps({
      ownerId: "owner",
      orchestratorThreadId: "parent",
      threadId: "child",
      observedStatusAt: NOW,
    });
    const seen = await deps.listOpenItems();

    tables.message_send_queue!.push({ ...item, id: "new", payload: { subagentRun: {} } });
    await deps.clearDeadRun(seen);

    expect(tables.threads![0]!.active_stream_id).toBe(left);
    expect(tables.message_send_queue!.map(({ status }) => status)).toEqual([
      "failed",
      "dispatching",
      "dispatching",
    ]);
    expect(tables.chat_stream_leases!.map(({ thread_id, kind }) => [thread_id, kind])).toEqual([
      ["child", "chat"],
      ["sibling", "subagent"],
    ]);
  });
});
