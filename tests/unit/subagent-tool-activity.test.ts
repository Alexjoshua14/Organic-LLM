import type { SubagentActivityRecord } from "@/lib/llm/subagents/threads/activity-record";
import type { SubagentThreadStore } from "@/lib/llm/subagents/worker/run-in-thread";

import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { generateText, isStepCount, tool } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";

import { listSubagentThreadRows, saveSubagentActivity } from "@/data/supabase/subagent-threads";
import { describeActivity } from "@/lib/arcadia/multitask/activity";
import {
  createActivityRecorder,
  SUBAGENT_ACTIVITY_MAX_CALLS,
} from "@/lib/llm/subagents/threads/activity-record";
import { summarizeToolCall } from "@/lib/llm/subagents/threads/activity-summary";
import { resolveGoalActivity } from "@/lib/llm/subagents/threads/activity";
import { runSubagentThreadTurn } from "@/lib/llm/subagents/worker/run-in-thread";
import { Logger } from "@/lib/logger";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

afterEach(() => mock.restore());

const PRIVATE = "PRIVATE-SENTINEL";
const call = (toolName: string, input: unknown = {}, toolCallId = "c1") => ({
  toolCallId,
  toolName,
  input,
});
const returned = (output: unknown) => ({ state: "returned" as const, output });

describe("tool call summaries", () => {
  test("no tool lets raw input, output or error text through", () => {
    const leaky = {
      query: PRIVATE,
      body: PRIVATE,
      args: [PRIVATE],
      prompt: PRIVATE,
      stdout: PRIVATE,
      stderr: PRIVATE,
      content: PRIVATE,
      command: `git grep ${PRIVATE}`,
      memories: [{ memory: PRIVATE }],
      messages: [PRIVATE],
      untrustedText: PRIVATE,
      sources: [{ url: "https://example.org/a", title: "A", untrustedText: PRIVATE }],
      data: { results: [{ url: "https://example.org/a", title: "A", text: PRIVATE }] },
    };

    for (const name of [
      "chronos_git",
      "chronos_list_repos",
      "ergon_list_issues",
      "ergon_get_document",
      "ergon_save_comment",
      "ergon_start_agent_run",
      "search_memories",
      "get_full_chat_history",
      "read_context_item",
      "web_search",
      "research_search",
      "research_read",
      "brand_new_tool",
    ]) {
      for (const outcome of [
        { state: "pending" as const },
        { state: "threw" as const },
        returned(leaky),
        returned({ ...leaky, error: PRIVATE }),
        returned({ ...leaky, success: false, error: PRIVATE }),
        returned(PRIVATE),
      ]) {
        expect(JSON.stringify(summarizeToolCall(call(name, leaky), outcome))).not.toContain(
          PRIVATE
        );
      }
    }
  });

  test("each connected agent's result keeps its own form", () => {
    expect(
      summarizeToolCall(
        call("chronos_git", { repo: "atlas", command: "log", args: ["-20"] }),
        returned({ repo: "atlas", branch: "main", head: "a".repeat(40), exitCode: 0 })
      )
    ).toMatchObject({ label: "git log · atlas", detail: "main · aaaaaaa", sources: [] });
    expect(
      summarizeToolCall(
        call("ergon_list_issues"),
        returned({ issues: [{ id: "MAP-1", title: "Routes", url: "/issue/MAP-1" }] })
      )
    ).toMatchObject({ label: "Listed 1 issue", items: [{ id: "MAP-1", title: "Routes" }] });
    expect(
      summarizeToolCall(call("ergon_get_document"), returned({ title: "Notes", content: "x" }))
        .items
    ).toMatchObject([{ id: "Notes" }]);
    expect(
      summarizeToolCall(
        call("web_search"),
        returned({
          data: {
            results: [
              { url: "https://example.org/a", title: "A" },
              { url: "javascript:alert(1)", title: "Bad" },
            ],
          },
        })
      ).sources
    ).toEqual([{ url: "https://example.org/a", title: "A" }]);
  });

  test("failures returned as data count as failed; ordinary git answers do not", () => {
    const git = (output: object) => summarizeToolCall(call("chronos_git"), returned(output)).failed;

    expect(git({ error: "refused" })).toBe(true);
    expect(git({ exitCode: 128 })).toBe(true);
    expect(git({ exitCode: null, timedOut: true })).toBe(true);
    expect(git({ exitCode: 1 })).toBeUndefined();
    expect(
      summarizeToolCall(call("ergon_get_issue", { id: "MAP-1" }), returned({ error: "x" }))
    ).toMatchObject({ failed: true, label: "Couldn’t read MAP-1" });
  });
});

describe("activity recorder", () => {
  const start = (id: string) => ({ toolCall: call("search_memories", {}, id) });
  const end = (id: string, output: unknown = {}) => ({
    ...start(id),
    toolOutput: { type: "tool-result" as const, output },
  });

  test("overlapping calls settle in order while a slow write is superseded, not overtaken", async () => {
    const saves: Array<{ record: SubagentActivityRecord; claim: boolean }> = [];
    let release = () => {};
    let active = 0;
    const recorder = createActivityRecorder({
      goalId: "g",
      save: async (record, claim) => {
        expect(++active).toBe(1);
        saves.push({ record, claim });
        if (saves.length === 1) await new Promise<void>((resolve) => (release = resolve));
        active--;
        return true;
      },
    });

    recorder.onToolExecutionStart(start("a"));
    recorder.onToolExecutionStart(start("b"));
    recorder.onToolExecutionEnd(end("b"));
    recorder.onToolExecutionEnd({ ...start("a"), toolOutput: { type: "tool-error" } });
    release();
    await recorder.flush();

    expect(saves.map(({ claim }) => claim)).toEqual([true, false]);
    expect(saves[0]!.record.calls).toEqual([]);
    expect(saves[1]!.record.calls.map(({ id, pending, failed }) => [id, pending, failed])).toEqual([
      ["a", undefined, true],
      ["b", undefined, undefined],
    ]);
  });

  test("a failed claim is retried as a claim; a refused write stops recording", async () => {
    const claims: boolean[] = [];
    const answers = [() => Promise.reject(new Error("down")), async () => true, async () => false];
    const recorder = createActivityRecorder({
      goalId: "g",
      save: (_record, claim) => {
        claims.push(claim);
        return answers.shift()!();
      },
    });

    await Bun.sleep(0);
    recorder.onToolExecutionStart(start("a"));
    await Bun.sleep(0);
    recorder.onToolExecutionEnd(end("a"));
    await Bun.sleep(0);
    recorder.onToolExecutionStart(start("b"));
    await recorder.flush();
    expect(claims).toEqual([true, true, false]);
  });

  test("the final flush cannot hold a run open", async () => {
    const recorder = createActivityRecorder({
      goalId: "g",
      save: () => new Promise(() => {}),
      flushMs: 5,
    });

    await recorder.flush();
  });

  test("keeps the latest calls and counts the rest", async () => {
    let last: SubagentActivityRecord | undefined;
    const recorder = createActivityRecorder({
      goalId: "g",
      save: async (record) => {
        last = record;
        return true;
      },
    });

    for (let i = 0; i < SUBAGENT_ACTIVITY_MAX_CALLS + 2; i++)
      recorder.onToolExecutionStart(start(`c${i}`));
    recorder.onToolExecutionEnd(end("c0"));
    await recorder.flush();
    expect(last!.calls).toHaveLength(SUBAGENT_ACTIVITY_MAX_CALLS);
    expect(last!.calls[0]!.id).toBe("c2");
    expect(last!.earlierCalls).toBe(2);
  });

  test("the SDK reports real tool starts, results and throws to the hooks", async () => {
    const seen: string[] = [];
    const recorder = createActivityRecorder({
      goalId: "g",
      save: async ({ calls }) => {
        seen.push(
          calls
            .map((c) => `${c.tool}:${c.pending ? "pending" : c.failed ? "failed" : "done"}`)
            .join()
        );
        return true;
      },
    });
    const usage = {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    };
    const step = (toolName: string) => ({
      content: [{ type: "tool-call" as const, toolCallId: toolName, toolName, input: "{}" }],
      finishReason: { unified: "tool-calls" as const, raw: undefined },
      usage,
      warnings: [],
    });
    const steps = [step("works"), step("breaks")];
    const run = (execute: () => Promise<unknown>) => tool({ inputSchema: z.object({}), execute });

    await generateText({
      model: new MockLanguageModelV4({ doGenerate: async () => steps.shift()! }),
      prompt: "go",
      stopWhen: isStepCount(2),
      onToolExecutionStart: recorder.onToolExecutionStart,
      onToolExecutionEnd: recorder.onToolExecutionEnd,
      tools: {
        works: run(async () => {
          await Bun.sleep(1);
          return {};
        }),
        breaks: run(async () => {
          await Bun.sleep(1);
          throw new Error(PRIVATE);
        }),
      },
    });
    await recorder.flush();
    expect(seen).toContain("works:pending");
    expect(seen).toContain("works:done,breaks:pending");
    expect(seen.at(-1)).toBe("works:done,breaks:failed");
  });
});

describe("worker runs", () => {
  async function run(fail: boolean) {
    const log: string[] = [];
    let record: SubagentActivityRecord | undefined;
    const store: SubagentThreadStore = {
      loadMessages: async () => [],
      appendMessages: async () => true,
      setStatus: async (_id, status) => {
        log.push(status);
      },
      saveActivity: async (_id, next) => {
        record = next;
        if (next.calls.some((c) => !c.pending)) log.push("activity");
        return true;
      },
    };

    await runSubagentThreadTurn({
      goal: {
        goalId: "g",
        agentId: "agent-coder",
        goal: "Look",
        assignedAt: 0,
        orchestratorId: "p",
      },
      threadId: "child",
      ownerId: "owner",
      modelId: "m",
      zeroDataRetention: true,
      store,
      generate: async ({ toolHooks }) => {
        const event = { toolCall: call("chronos_git", { command: "log", repo: "atlas" }) };

        toolHooks!.onToolExecutionStart(event);
        toolHooks!.onToolExecutionEnd({
          ...event,
          toolOutput: { type: "tool-result", output: { exitCode: 0 } },
        });
        if (fail) throw new Error("model stopped");
        return { text: "Done." };
      },
    });

    return { log, record };
  }

  test("activity is saved before the status settles, even when the run fails midway", async () => {
    for (const [fail, status] of [
      [false, "done"],
      [true, "blocked"],
    ] as const) {
      const { log, record } = await run(fail);

      expect(log).toEqual(["working", "activity", status]);
      expect(record?.calls).toHaveLength(1);
    }
  });
});

describe("reading an assignment's activity", () => {
  const row = {
    threadId: "child",
    agentId: "agent-coder",
    status: "working",
    statusAt: null,
    activity: {
      goalId: "g",
      earlierCalls: 0,
      calls: [{ id: "a", tool: "chronos_git", verb: "Reading", pending: true, sources: [] }],
    },
  };
  const read = (goalId: string, status: "working" | "done" | "blocked") =>
    resolveGoalActivity({ row, messages: [], goalId, status }).calls;
  const base = { agentId: "a", name: "Reed", role: "coder", goalId: "g" };

  test("a pending call is live while working and unfinished afterwards", () => {
    const calls = read("g", "working");

    expect(describeActivity({ ...base, status: "working", calls })).toMatchObject({
      verb: "Reading",
      reaching: true,
    });
    for (const status of ["done", "blocked"] as const) {
      const [ended] = read("g", status);

      expect(ended).toMatchObject({ unfinished: true });
      expect(ended!.pending).toBeUndefined();
    }
  });

  test("another assignment's record is never shown", () => {
    expect(read("other", "working")).toEqual([]);
  });
});

describe("storage", () => {
  const { env } = process;
  const originalSecret = env.ORGANIC_LLM_ROOT_SECRET;

  beforeAll(() => {
    env.ORGANIC_LLM_ROOT_SECRET ??= "test-root-secret";
  });
  afterAll(() => {
    if (originalSecret === undefined) delete env.ORGANIC_LLM_ROOT_SECRET;
    else env.ORGANIC_LLM_ROOT_SECRET = originalSecret;
  });

  const OWNER = "00000000-0000-4000-8000-000000000001";
  const CHILD = "00000000-0000-4000-8000-000000000002";
  const record = (goalId: string, id: string): SubagentActivityRecord => ({
    goalId,
    earlierCalls: 0,
    calls: [{ id, tool: "ergon_get_issue", label: `Read ${PRIVATE}`, sources: [] }],
  });

  /** One child row behind the query shapes this module uses. */
  function fakeThreads(options: { column: boolean }) {
    const row: Record<string, unknown> = {
      id: CHILD,
      subagent_agent_id: "agent-coder",
      subagent_status: "working",
      subagent_status_at: null,
      subagent_activity: null,
    };
    const missing = { message: "column threads.subagent_activity does not exist" };

    spyOn(supabaseAdmin, "from").mockImplementation((() => ({
      select: (columns: string) => {
        const result =
          !options.column && columns.includes("subagent_activity")
            ? { data: null, error: missing }
            : {
                data: [Object.fromEntries(columns.split(", ").map((c) => [c, row[c]]))],
                error: null,
              };
        const query = { eq: () => query, order: async () => result };

        return query;
      },
      update: (values: Record<string, unknown>) => {
        let matches = true;
        const query = {
          eq: () => query,
          like: (column: string, pattern: string) => {
            matches = String(row[column] ?? "").startsWith(pattern.slice(0, -1));

            return query;
          },
          select: async () => {
            if (!options.column) return { data: null, error: missing };
            if (matches) Object.assign(row, values);

            return { data: matches ? [{ id: CHILD }] : [], error: null };
          },
        };

        return query;
      },
    })) as never);

    return row;
  }
  const save = (goalId: string, id: string, claim: boolean) =>
    saveSubagentActivity({ threadId: CHILD, ownerId: OWNER, record: record(goalId, id), claim });

  test("round-trips, and an older run cannot overwrite the current assignment", async () => {
    const row = fakeThreads({ column: true });

    expect(await save("goal-1", "a", true)).toBe(true);
    expect(await save("goal-1", "b", false)).toBe(true);
    expect(await save("goal-2", "c", true)).toBe(true);
    expect(await save("goal-1", "late", false)).toBe(false);
    expect(String(row.subagent_activity)).toStartWith("goal-2:");
    const [child] = await listSubagentThreadRows("parent", OWNER, { activity: true });

    expect(child!.activity).toEqual(record("goal-2", "c"));
    expect((await listSubagentThreadRows("parent", OWNER))[0]).not.toHaveProperty("activity");
    expect(await save("goal%", "d", true)).toBe(false);
  });

  test("without the migration the board still lists every subagent", async () => {
    spyOn(Logger.prototype, "warn").mockImplementation(() => {});
    fakeThreads({ column: false });

    expect(await listSubagentThreadRows("parent", OWNER, { activity: true })).toMatchObject([
      { threadId: CHILD, agentId: "agent-coder", status: "working" },
    ]);
    expect(await save("goal-1", "a", true)).toBe(false);
  });

  test("the stored activity is encrypted", async () => {
    const row = fakeThreads({ column: true });

    await save("goal-1", "a", true);
    expect(String(row.subagent_activity)).toStartWith("goal-1:enc:");
    expect(String(row.subagent_activity)).not.toContain(PRIVATE);
  });
});
