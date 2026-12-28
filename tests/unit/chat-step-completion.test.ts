import type { ModelMessage } from "ai";

import { describe, expect, test } from "bun:test";

import { computeMainChatMaxSteps } from "@/lib/api/chat-max-steps";
import { getChatTurnStopReason } from "@/lib/chat/chat-turn-stop";

import {
  FINAL_STEP_NOTICE,
  PENULTIMATE_STEP_NOTICE,
  THREE_STEPS_NOTICE,
  prepareChatCompletionStep,
  withTurnContext,
} from "@/lib/api/chat-step-completion";

const messages: ModelMessage[] = [
  { role: "user", content: "Find the answer" },
  {
    role: "assistant",
    content: [{ type: "tool-call", toolCallId: "t1", toolName: "lookup", input: {} }],
  },
];
const base = { maxSteps: 16, hasTools: true, messages };

function lastText(result: ReturnType<typeof prepareChatCompletionStep>): string {
  const last = result?.messages?.at(-1);

  expect(last?.role).toBe("user");
  return JSON.stringify(last?.content);
}

describe("chat completion steps", () => {
  test("ordinary steps and tool-free turns remain unchanged", () => {
    expect(prepareChatCompletionStep({ ...base, stepNumber: 12 })).toEqual({});
    expect(prepareChatCompletionStep({ ...base, stepNumber: 15, hasTools: false })).toEqual({});
  });

  test.each([16, 32])("warns with three of %i steps left and keeps tools available", (maxSteps) => {
    const result = prepareChatCompletionStep({ ...base, maxSteps, stepNumber: maxSteps - 3 });

    expect(lastText(result)).toContain(THREE_STEPS_NOTICE);
    expect(result?.toolChoice).toBeUndefined();
    expect(result?.activeTools).toBeUndefined();
  });

  test("penultimate step appends a notice without touching instructions or tools", () => {
    const result = prepareChatCompletionStep({ ...base, stepNumber: 14 });

    expect(result?.messages?.slice(0, messages.length)).toEqual(messages);
    expect(result?.messages).toHaveLength(messages.length + 1);
    expect(lastText(result)).toContain(PENULTIMATE_STEP_NOTICE);
    expect(result?.instructions).toBeUndefined();
    expect(result?.activeTools).toBeUndefined();
    expect(result?.toolChoice).toBeUndefined();
  });

  test.each([1, 2, 8, 16, 32])("last of %i steps is reserved for a final reply", (maxSteps) => {
    const result = prepareChatCompletionStep({ ...base, maxSteps, stepNumber: maxSteps - 1 });

    expect(result?.toolChoice).toBe("none");
    // Tool definitions and instructions stay as they were, so the cache prefix survives.
    expect(result?.activeTools).toBeUndefined();
    expect(result?.instructions).toBeUndefined();
    expect(result?.messages?.slice(0, messages.length)).toEqual(messages);
    expect(lastText(result)).toContain(FINAL_STEP_NOTICE);
    expect(lastText(result)).not.toContain(PENULTIMATE_STEP_NOTICE);
  });

  test("keeps Claude's thinking inside the loop and drops it on the tool-free last step", () => {
    const loop: ModelMessage[] = [
      messages[0]!,
      {
        role: "assistant",
        content: [
          {
            type: "reasoning",
            text: "Look it up.",
            providerOptions: { anthropic: { signature: "sig" } },
          },
          { type: "tool-call", toolCallId: "t1", toolName: "lookup", input: {} },
        ],
      },
    ];
    const penultimate = prepareChatCompletionStep({ ...base, messages: loop, stepNumber: 14 });
    const last = prepareChatCompletionStep({ ...base, messages: loop, stepNumber: 15 });

    expect(penultimate?.messages?.slice(0, 2)).toEqual(loop);
    expect(last?.messages?.slice(0, 2)).toEqual(messages);
  });

  test("does not mutate the step's input messages", () => {
    const input = [...messages];

    prepareChatCompletionStep({ ...base, messages: input, stepNumber: 15 });
    expect(input).toEqual(messages);
  });
});

describe("turn context", () => {
  test("goes after the conversation, leaving the history prefix untouched", () => {
    const out = withTurnContext(messages, ["[Orchestrator]\nboard", "[Worktable]"]);

    expect(out.slice(0, messages.length)).toEqual(messages);
    expect(out).toHaveLength(messages.length + 1);
    expect(out.at(-1)?.role).toBe("user");
    expect(JSON.stringify(out.at(-1)?.content)).toContain("[Orchestrator]\\nboard");
  });

  test("no fragments, no extra message", () => {
    expect(withTurnContext(messages, [])).toBe(messages);
  });
});

describe("Arcadia turn limits and recovery", () => {
  test("Arcadia gets more tool steps without changing the ordinary chat limit", () => {
    expect(computeMainChatMaxSteps({ experience: "arcadia", hasTools: true })).toBe(32);
    expect(computeMainChatMaxSteps({ experience: "arcadia", hasTools: false })).toBe(8);
    expect(computeMainChatMaxSteps({ experience: undefined, hasTools: true })).toBe(16);
  });

  const ended = {
    finishReason: "stop",
    isAborted: false,
    stoppedForBudget: false,
    awaitingChoice: false,
    incompleteToolCalls: false,
    reachedStepLimit: false,
    finalStepHadText: true,
  } as const;

  test("a real final reply at the cap needs no recovery prompt", () => {
    expect(getChatTurnStopReason({ ...ended, reachedStepLimit: true })).toBeUndefined();
    expect(
      getChatTurnStopReason({ ...ended, reachedStepLimit: true, finalStepHadText: false })
    ).toBe("step-limit");
  });

  test("distinguishes interruptions, hard limits, and intentional choice pauses", () => {
    expect(getChatTurnStopReason({ ...ended, finishReason: "length" })).toBe("output-limit");
    expect(getChatTurnStopReason({ ...ended, finishReason: "content-filter" })).toBe(
      "content-filter"
    );
    expect(getChatTurnStopReason({ ...ended, stoppedForBudget: true })).toBe("plan-limit");
    expect(getChatTurnStopReason({ ...ended, finishReason: "interrupted" })).toBe("interrupted");
    expect(getChatTurnStopReason({ ...ended, incompleteToolCalls: true })).toBe("interrupted");
    expect(
      getChatTurnStopReason({ ...ended, finishReason: "tool-calls", awaitingChoice: true })
    ).toBeUndefined();
  });
});
