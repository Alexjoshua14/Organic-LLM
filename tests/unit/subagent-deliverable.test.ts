import type { JSONValue, LanguageModelUsage, ModelMessage, UIMessage } from "ai";

import { describe, expect, mock, test } from "bun:test";
import { planOutOfTimeReport, planReportRecovery } from "@/lib/llm/subagents/worker/deliverable";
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
  toolSchemaText: "[]",
  messages: [{ role: "user" as const, content: goal.goal }],
};
const step = {
  toolResults: [{ toolCallId: "lookup" }],
  usage: { inputTokens: 2500, outputTokens: 250 } as LanguageModelUsage,
};
const lookup = (value: unknown): ModelMessage[] => [
  {
    role: "assistant",
    content: [
      { type: "reasoning", text: "" },
      { type: "text", text: "I am checking." },
      { type: "tool-call", toolCallId: "lookup", toolName: "lookup", input: {} },
    ],
  },
  {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: "lookup",
        toolName: "lookup",
        output: { type: "json", value: value as JSONValue },
      },
    ],
  },
];
const silence: ModelMessage = { role: "assistant", content: [{ type: "reasoning", text: "" }] };
const attempt = {
  text: "",
  finishReason: "stop",
  steps: [step],
  responseMessages: [...lookup("Found one."), silence],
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
      const tickets = Array.from({ length: count }, (_, i) => ({ key: "TEST-" + i }));
      const plan = planReportRecovery(
        {
          ...attempt,
          steps: Array(count === 20 ? 3 : 1).fill(step),
          responseMessages: [...lookup(tickets), silence],
        },
        input
      )!;

      expect(plan.messages.map(({ role }) => role)).toEqual(["user", "assistant", "tool", "user"]);
      expect(plan.messages.at(-1)!.content).toContain("cannot call tools");
      expect(JSON.stringify(plan.messages)).toContain("TEST-" + (count - 1));
      expect(JSON.stringify(plan.messages)).not.toContain('"reasoning"');
      // The caller keeps the run's own instructions and tools, so the plan carries neither.
      expect(Object.keys(plan).sort()).toEqual(["maxOutputTokens", "messages"]);
    });
  }

  test("the report gets a full step, a short one near the spending limit, then none", () => {
    const after = (cost: string) => () =>
      planReportRecovery(
        { ...attempt, steps: [{ ...step, providerMetadata: { gateway: { cost } } }] },
        { ...input, modelId: models.anthropic.sonnet.id }
      )?.maxOutputTokens;

    expect(after("0.01")()).toBe(subagentRunLimits(false, models.anthropic.sonnet.id).maxOutputTokens);
    expect(after("0.9")()).toBe(1_200);
    expect(after("0.995")).toThrow("spending limit");
  });

  test("a cut-off reply gets one request for a shorter report, even before any tool ran", () => {
    const cut = { ...attempt, text: "Half of the", finishReason: "length" };
    const plan = planReportRecovery(cut, input)!;
    const first = planReportRecovery(
      { ...cut, steps: [{ ...step, toolResults: [] }], content: [], responseMessages: [silence] },
      input
    )!;

    for (const { messages } of [plan, first]) {
      const closing = String(messages.at(-1)!.content);

      expect(closing).toContain("Return the requested report now");
      expect(closing).toContain("cut off");
      expect(closing).toContain("Half of the");
    }
  });

  test("a cut-off reply that can't be recovered keeps its draft and says which limit it was", () => {
    const steps = Array(subagentRunLimits(false, input.modelId).maxSteps).fill(step);
    const attemptAt = () =>
      planReportRecovery({ ...attempt, text: "Half of the", finishReason: "length", steps }, input);

    let stop: unknown;

    try {
      attemptAt();
    } catch (error) {
      stop = error;
    }
    expect(stop).toMatchObject({ finishReason: "step_limit", draft: "Half of the" });
  });

  test("a run out of time reports briefly from its evidence, or says it has none", () => {
    const progress = { steps: [step], messages: [...input.messages, ...lookup("Found one.")] };
    const plan = planOutOfTimeReport(progress, input);

    expect(plan.maxOutputTokens).toBe(4_000);
    expect(JSON.stringify(plan.messages)).toContain("Found one.");
    // Writing that needs no tools can run out of time too. The assignment is enough to answer.
    expect(
      planOutOfTimeReport({ steps: [], messages: input.messages }, input).messages.map(
        ({ role }) => role
      )
    ).toEqual(["user", "user"]);
    expect(() => planOutOfTimeReport(undefined, input)).toThrow("ran out of time");
  });

  test("unresolved tools, denied approvals, provider stops and exhausted allowances never repeat", () => {
    for (const change of [
      { content: [{ type: "tool-approval-request" }] },
      { content: [{ type: "tool-error" }] },
      { content: [{ type: "tool-call", toolCallId: "unsatisfied" }] },
      { steps: [] },
      { finishReason: "content-filter" },
      { finishReason: "error" },
      { steps: Array(subagentRunLimits(false, input.modelId).maxSteps).fill(step) },
      { steps: [{ ...step, providerMetadata: { gateway: { cost: "1" } } }] },
      { steps: [{ ...step, usage: {} as LanguageModelUsage }] },
    ])
      expect(() => planReportRecovery({ ...attempt, ...change }, input)).toThrow();
  });
});
