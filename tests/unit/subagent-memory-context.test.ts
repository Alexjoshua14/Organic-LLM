import type { UIMessage } from "ai";
import type { ContextItemSnapshot } from "@/lib/llm/subagents/threads/context-items";
import type { SubagentMemoryAccess } from "@/lib/llm/subagents/threads/memory-context";

import { describe, expect, mock, test } from "bun:test";

import { callsTool, installClaudeGateway, says } from "../helpers/claude-gateway";
import { mockAllowedWorkerBudget } from "../helpers/llm-budget";
import { runAssignment } from "../helpers/subagent-run";
import {
  resolveAssignmentMemory,
  resolveMemoryItems,
} from "@/lib/llm/subagents/threads/memory-resolution";
import { readSubagentContext } from "@/lib/llm/subagents/threads/context-items";
import { withMemoryAccess } from "@/lib/llm/subagents/orchestrator/context-sources";
import { bindSubagentMemory } from "@/lib/llm/subagents/orchestrator/context-source-deps";
import {
  memoryReferenceOnly,
  withoutAssignmentMemories,
} from "@/lib/llm/subagents/threads/memory-context";
import {
  buildSubagentGoalMessage,
  buildSubagentReplyMessage,
} from "@/lib/llm/subagents/threads/messages";
import { buildSubagentResumeMessage } from "@/lib/llm/subagents/threads/resume";
import { prepareWorkerTools, workerModelMessages } from "@/lib/llm/subagents/worker/prepare-input";
import { createWorkCollector, withSavedWork } from "@/lib/llm/subagents/threads/saved-work";

const memory: ContextItemSnapshot = {
  itemId: "page",
  kind: "memory",
  text: "OBSOLETE",
  label: "OLD-HEADING",
  sourceRef: "memory:id",
  agentId: null,
  sourceMessageId: null,
};
const note: ContextItemSnapshot = {
  itemId: "note",
  kind: "note",
  text: "Project instructions",
  label: null,
  agentId: null,
  sourceMessageId: null,
};

function assignment(items: ContextItemSnapshot[], context = "Project instructions") {
  return buildSubagentGoalMessage({
    id: "goal",
    goalId: "goal",
    goal: "Draft the report.",
    context,
    subagentContext: { version: 1, history: { mode: "fresh", messageIds: [] }, items },
  });
}

function admission() {
  let enabled = true;
  const access = {
    generation: 0,
    current: mock(async () => enabled),
    read: mock(async () => new Map([["id", "NEW-VALUE"]])),
  } satisfies SubagentMemoryAccess;
  return {
    access,
    revoke: () => {
      enabled = false;
    },
  };
}

const worker = {
  chatId: "child",
  sbUserId: "fictional",
  model: "test-model",
  system: "Test",
  messages: [],
  initialMessageCount: 1,
  toolPolicy: { memory: true, webSearch: false, chatHistory: false },
};
const execution = { toolCallId: "read", messages: [], context: undefined };

describe("Subagent memory consent and stale work", () => {
  test("missing, invalid or revoked stamps never re-enable memory from the hard-set policy", async () => {
    expect(bindSubagentMemory("owner")).toBeUndefined();
    expect(bindSubagentMemory("owner", -1)).toBeUndefined();
    expect(bindSubagentMemory("", 0)).toBeUndefined();
    expect(bindSubagentMemory("owner", 0)?.generation).toBe(0);
    const { access, revoke } = admission();
    revoke();
    for (const memoryAccess of [undefined, access]) {
      const result = await prepareWorkerTools({
        ...worker,
        memoryAccess,
        toolAllowlist: ["search_memories", "list_recent_memories"],
      });

      expect(Object.keys(result.tools)).toEqual([]);
    }
    expect(access.read).not.toHaveBeenCalled();
  });

  test("old snapshots never become assignments, history, resume input or pages even when a new permit exists", async () => {
    const legacy = assignment([memory, note], "[Memory · OLD-HEADING]\nOBSOLETE");
    const { access } = admission();

    const fresh = await resolveAssignmentMemory(legacy, access);
    expect(JSON.stringify(fresh)).not.toMatch(/OBSOLETE|OLD-HEADING|NEW-VALUE/);
    expect(readSubagentContext(fresh)?.items).toEqual([note]);
    expect(access.read).not.toHaveBeenCalled();
    const next = buildSubagentResumeMessage({
      id: "next",
      original: legacy,
      recent: [legacy],
      cause: null,
    });
    expect(JSON.stringify(next)).not.toMatch(/OBSOLETE|OLD-HEADING/);
    const model = await workerModelMessages([legacy], next);
    expect(JSON.stringify(model)).not.toMatch(/OBSOLETE|OLD-HEADING/);
    expect(JSON.stringify(model)).toContain("Draft the report.");
    expect(JSON.stringify(legacy)).toContain("OBSOLETE");
  });

  test("archive, erase, foreign ownership and an invalidated source range never fall back to saved text", async () => {
    const items = [
      memory,
      { ...memory, sourceRef: "memory:absent" },
      { ...memory, sourceRef: "strata:id" },
      { ...memory, sourceOffset: 9999 },
      note,
    ];
    const { access } = admission();
    const resolved = await resolveMemoryItems(items, access);
    expect(access.read).toHaveBeenCalledTimes(1);
    expect(resolved.get(memory)?.text).toBe("NEW-VALUE");
    expect(resolved.size).toBe(2);
    expect(resolved.get(note)).toBe(note);
    const inaccessible = await resolveMemoryItems(items);
    expect([...inaccessible.values()]).toEqual([note]);
    const failed = await resolveMemoryItems(items, {
      ...access,
      current: async () => {
        throw new Error("migration missing");
      },
    });
    expect([...failed.values()]).toEqual([note]);
  });

  test("a correction while a bundled ref or lookup is being read drops the result", async () => {
    const { access, revoke } = admission();
    const results = await resolveMemoryItems([memory, note], {
      ...access,
      read: async () => {
        revoke();
        return new Map([["id", "IN-FLIGHT"]]);
      },
    });
    expect([...results.values()]).toEqual([note]);

    const identity = admission();
    const sources = withMemoryAccess(
      {
        read: async (ref) => {
          identity.revoke();
          return { ok: true, document: { ref, title: "title", text: "IN-FLIGHT" } };
        },
        search: async () => {
          throw new Error("memory search after revocation");
        },
        relevantMemories: async () => {
          throw new Error("automatic lookup after revocation");
        },
      },
      identity.access
    );
    expect((await sources.read("MEMORY:id")).ok).toBe(false);
    expect((await sources.search("memory", "subject")).ok).toBe(false);
    expect((await sources.relevantMemories("subject")).ok).toBe(false);
    expect((await sources.read("strata:id")).ok).toBe(true);
  });

  test("current references resolve only the selected range and paging stops when the generation changes", async () => {
    const { access, revoke } = admission();
    const original = assignment([
      { ...memoryReferenceOnly(memory), sourceOffset: 4, sourceLimit: 5 },
      note,
    ]);
    const live = await resolveAssignmentMemory(original, access);
    const frozen = JSON.stringify(original);

    expect(frozen).not.toMatch(/OBSOLETE|NEW-VALUE|OLD-HEADING/);
    expect(JSON.stringify(live.parts)).toContain("VALUE");
    expect(JSON.stringify(live.parts)).not.toContain("NEW-");
    expect(JSON.stringify(withoutAssignmentMemories(live))).not.toContain("VALUE");

    const { tools } = await prepareWorkerTools({
      ...worker,
      memoryAccess: access,
      assignment: live,
    });
    const page = (itemId: string) => tools.read_context_item!.execute!({ itemId }, execution);
    expect(await page("page")).toMatchObject({ content: "VALUE" });
    revoke();
    expect(await page("page")).toMatchObject({ error: expect.any(String) });
    expect(await page("note")).toMatchObject({ content: "Project instructions" });
    expect(await tools.search_memories!.execute!({ query: "anything" }, execution)).toMatchObject({
      success: false,
    });
  });

  test("worker dispatch skips old queue payloads, and a change during generation discards a late report", async () => {
    const { access, revoke } = admission();
    const original = assignment([memoryReferenceOnly(memory)]);
    const seen: string[] = [];
    const run = async (memoryAccess?: SubagentMemoryAccess) =>
      runAssignment({
        assignment: original,
        memoryAccess,
        generate: async ({ messages }) => {
          seen.push(JSON.stringify(messages));
          if (memoryAccess) revoke();
          return { text: "Late draft with NEW-VALUE" };
        },
      });
    await run();
    expect(seen[0]).not.toContain("NEW-VALUE");
    expect(access.read).not.toHaveBeenCalled();
    const stale = await run(access);

    expect(seen[1]).toContain("NEW-VALUE");
    expect(stale.failed).toBe(true);
    expect(JSON.stringify(stale.saved)).not.toContain("NEW-VALUE");
    expect(stale.states.at(-1)).toBe("blocked");
    await run(access);
    expect(seen[2]).not.toContain("NEW-VALUE");
    expect(access.read).toHaveBeenCalledTimes(1);
  });

  test("a malformed snapshot cannot relabel a memory as a trusted note for paging", async () => {
    const collision = assignment([memory, { ...note, itemId: memory.itemId }], "OBSOLETE");
    expect(readSubagentContext(collision)).toBeUndefined();
    expect(JSON.stringify(withoutAssignmentMemories(collision))).not.toContain("OBSOLETE");
  });

  test("revocation between SDK steps prevents a second model request or saved draft", async () => {
    const restoreBudget = mockAllowedWorkerBudget();
    const gateway = installClaudeGateway("structure");

    try {
      gateway.script.push(
        [callsTool("read_context_item", { itemId: "page" })],
        [says("Unsafe second step.")]
      );
      const run = await runAssignment({
        assignment: assignment([memoryReferenceOnly(memory)]),
        memoryAccess: { ...admission().access, current: async () => gateway.requests.length === 0 },
      });

      expect(gateway.requests).toHaveLength(1);
      expect(JSON.stringify(gateway.requests[0]!.prompt)).toContain("NEW-VALUE");
      expect(run.failed).toBe(true);
      expect(JSON.stringify(run.saved)).not.toMatch(/NEW-VALUE|Unsafe second step/);
    } finally {
      gateway.restore();
      restoreBudget();
    }
  });

  test("resumed work cannot save or replay memory results, even through context paging", async () => {
    const collector = createWorkCollector(new Set(["note"]));
    const calls = [
      "search_memories",
      "list_recent_memories",
      "read_context_item",
      "context_lookup",
    ].map((tool, id) => ({
      tool,
      id: String(id),
      input: { itemId: "page" },
      output: "SAVED-SECRET",
    }));
    for (const call of calls) {
      const event = { toolCall: { toolCallId: call.id, toolName: call.tool, input: call.input } };
      collector.onToolExecutionStart(event);
      collector.onToolExecutionEnd({
        ...event,
        toolOutput: { type: "tool-result", output: call.output },
      });
    }
    expect(collector.saved()).toBeUndefined();
    const reply: UIMessage = buildSubagentReplyMessage({
      goalId: "goal",
      text: "Pending",
      modelId: "test",
      work: { calls, earlierCalls: 0 },
    });
    expect(JSON.stringify(withoutAssignmentMemories(reply))).not.toContain("SAVED-SECRET");
    const resumed = withSavedWork([reply], "goal", new Set(["note"]));
    expect(JSON.stringify(resumed[0]!.parts)).not.toContain("SAVED-SECRET");
    const model = await workerModelMessages(resumed, assignment([note]));
    expect(JSON.stringify(model)).not.toContain("SAVED-SECRET");
  });
});
