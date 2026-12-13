import type { LanguageModelUsage, UIMessage } from "ai";

import { describe, expect, mock, test } from "bun:test";
import { planReportRecovery } from "@/lib/llm/subagents/worker/deliverable";
import { runSubagentThreadTurn } from "@/lib/llm/subagents/worker/run-in-thread";
import { runWorkerGoalWithModel } from "@/lib/llm/subagents/worker/run-with-model";
import { subagentRunLimits } from "@/lib/llm/subagents/worker/cost-limits";
import { models } from "@/lib/schemas/chat-models";

const goal = {
  goalId: "g1",
  agentId: "planner",
  assignedAt: 1,
  orchestratorId: "parent",
  goal: "Identify the most important dependency across recent work.",
};
const input = {
  modelId: models.anthropic.haiku.id,
  research: false,
  instructions: "Only use verified sources.",
  messages: [{ role: "user" as const, content: goal.goal }],
};
const step = {
  toolResults: [{ toolCallId: "lookup" }],
  usage: { inputTokens: 2500, outputTokens: 250 } as LanguageModelUsage,
};
const attempt = {
  text: "",
  finishReason: "stop",
  steps: [step],
  responseMessages: [{ role: "assistant" as const, content: "I am checking." }],
  content: [{ type: "tool-call", toolCallId: "lookup" }],
};

describe("worker deliverables", () => {
  for (const text of ["", "\n   \t", "\u200b", "I finished without anything to report."]) {
    test("an empty or synthetic reply blocks, even when the model returned normally", async () => {
      const saved: UIMessage[] = [];
      const states: string[] = [];
      const recordUsage = mock(async () => {});
      const result = await runSubagentThreadTurn({
        goal,
        threadId: "child",
        modelId: input.modelId,
        ownerId: "owner",
        zeroDataRetention: true,
        generate: async () => ({ text }),
        recordUsage,
        store: {
          loadMessages: async () => [],
          appendMessages: async (_, rows) => {
            saved.push(...rows);
            return true;
          },
          setStatus: async (_, state) => {
            states.push(state);
          },
        },
      });

      expect(recordUsage).toHaveBeenCalledTimes(1);
      expect(result.completed).toBe(false);
      expect(states).toEqual(["working", "blocked"]);
      expect(saved).toHaveLength(1);
      expect(saved[0].metadata).toMatchObject({ failed: true });
      expect(result.events.map((e) => e.kind)).toEqual(["progress", "failure"]);
      expect(JSON.stringify(saved)).not.toContain("I finished without anything to report.");

      const other = await runWorkerGoalWithModel({ goal, generateText: async () => ({ text }) });
      expect(other.completed).toBe(false);
      expect(other.events.at(-1)?.kind).toBe("failure");
    });
  }

  test("a verified negative finding is a real report", () => {
    expect(
      planReportRecovery(
        { ...attempt, text: "No tickets were updated in the last 24 hours." },
        input
      )
    ).toBeNull();
  });

  for (const count of [1, 5, 20]) {
    test("one text-only synthesis is possible after reading " + count + " tickets", () => {
      const stepCount = count === 20 ? 3 : 1;
      const plan = planReportRecovery(
        {
          ...attempt,
          steps: Array(stepCount).fill(step),
          responseMessages: [
            {
              role: "assistant",
              content: JSON.stringify(
                Array.from({ length: count }, (_, i) => ({ key: "TEST-" + i }))
              ),
            },
          ],
        },
        input
      );
      expect(plan?.instructions).toContain(input.instructions);
      expect(plan?.instructions).toContain("cannot call tools");
      expect(plan?.messages).toHaveLength(2);
      expect(plan?.maxOutputTokens).toBeLessThanOrEqual(1200);
      expect(plan).not.toHaveProperty("tools");
    });
  }
  test("unresolved tools, denied approvals, provider stops and exhausted allowances never repeat", () => {
    for (const change of [
      { content: [{ type: "tool-approval-request" }] },
      { content: [{ type: "tool-error" }] },
      { content: [{ type: "tool-call", toolCallId: "unsatisfied" }] },
      { steps: [] },
      { finishReason: "content-filter" },
      { finishReason: "length" },
      { finishReason: "error" },
      { steps: Array(subagentRunLimits(false).maxSteps).fill(step) },
      { steps: [{ ...step, providerMetadata: { gateway: { cost: "0.25" } } }] },
      { steps: [{ ...step, usage: {} as LanguageModelUsage }] },
    ])
      expect(() => planReportRecovery({ ...attempt, ...change }, input)).toThrow();
  });
});
