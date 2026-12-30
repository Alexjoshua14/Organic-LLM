import type { SubagentThreadRow } from "@/lib/llm/subagents/threads/snapshot";
import type { UIMessage } from "ai";

import { describe, expect, test } from "bun:test";

import { buildHeartbeatPrompt } from "@/lib/llm/subagents/heartbeat/evaluate";
import { createReadSubagentThreadTool } from "@/lib/llm/subagents/orchestrator/read-subagent-thread-tool";
import {
  describeSubagentFinish,
  SUBAGENT_FINISH_REASONS,
} from "@/lib/llm/subagents/threads/finish-reason";
import {
  buildSubagentGoalMessage,
  buildSubagentReplyMessage,
} from "@/lib/llm/subagents/threads/messages";
import {
  buildSubagentThreadSnapshot,
  formatSubagentStatusFragment,
} from "@/lib/llm/subagents/threads/snapshot";

const row = (status: string): SubagentThreadRow => ({
  threadId: "child",
  agentId: "agent-researcher",
  status,
  statusAt: new Date().toISOString(),
});
const goal = buildSubagentGoalMessage({ goal: "Compare the options.", goalId: "g1" });
const reply = (args: Partial<Parameters<typeof buildSubagentReplyMessage>[0]>) =>
  buildSubagentReplyMessage({ text: "Findings.", goalId: "g1", modelId: "m", ...args });

describe("why a subagent's run ended", () => {
  test("every reason but a plain finish says what happened and what to do next", () => {
    for (const reason of SUBAGENT_FINISH_REASONS) {
      const line = describeSubagentFinish(reason, false);

      if (reason === "completed") expect(line).toBeNull();
      else expect(line).toMatch(/^Stopped because .+\. .+\.$/);
    }
  });

  test("reaches the orchestrator's status text, the heartbeat and the thread reader", async () => {
    const messages: UIMessage[] = [goal, reply({ failed: true, finishReason: "cost_limit" })];
    const snapshot = buildSubagentThreadSnapshot(row("blocked"), messages);
    const reader = createReadSubagentThreadTool({
      orchestratorThreadId: "parent",
      deps: { listChildren: async () => [row("blocked")], loadMessages: async () => messages },
    });
    const read = await reader.execute!(
      { agentId: "agent-researcher" },
      { toolCallId: "t", messages: [], context: {} } as never
    );

    for (const text of [
      formatSubagentStatusFragment([snapshot]),
      buildHeartbeatPrompt({ previous: [], current: [snapshot] }),
      JSON.stringify(read),
    ])
      expect(text).toContain("Stopped because it reached the cost limit for one run.");
  });

  test("a long reply opens with its start, and the rest can be read page by page", async () => {
    const text = `I couldn't finish this. ${"finding ".repeat(5_000)}The end.`;
    const messages: UIMessage[] = [goal, reply({ text, id: "long" })];
    const reader = createReadSubagentThreadTool({
      orchestratorThreadId: "parent",
      deps: { listChildren: async () => [row("blocked")], loadMessages: async () => messages },
    });
    type Page = { success: boolean; messages: Array<{ text: string; nextOffset?: number }> };
    const read = (args: object) =>
      reader.execute!(
        { agentId: "agent-researcher", ...args },
        { toolCallId: "t", messages: [], context: {} } as never
      ) as Promise<Page>;
    let part = (await read({})).messages.at(-1)!;
    let whole = part.text;

    expect(part.text).toStartWith("I couldn't finish this.");
    while (part.nextOffset !== undefined) {
      part = (await read({ messageId: "long", offset: part.nextOffset })).messages[0]!;
      whole += part.text;
    }
    expect(whole).toBe(text);
    expect((await read({ messageId: "unknown" })).success).toBe(false);
  });

  test("a report that a limit cut short is told apart from a failure", () => {
    const early = buildSubagentThreadSnapshot(row("done"), [
      goal,
      reply({ finishReason: "time_limit" }),
    ]);

    expect(early.lastFinish).toContain("Wrapped up early because it ran out of time");
  });

  test("a plain finish, an older reply and a new assignment add nothing", () => {
    for (const messages of [
      [goal, reply({ finishReason: "completed" })],
      [goal, reply({})],
      [reply({ failed: true, finishReason: "error" }), goal],
    ])
      expect(buildSubagentThreadSnapshot(row("done"), messages).lastFinish).toBeNull();
  });
});
