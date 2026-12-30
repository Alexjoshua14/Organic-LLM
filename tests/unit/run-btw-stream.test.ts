import { afterAll, afterEach, beforeEach, expect, mock, test } from "bun:test";
import { MockLanguageModelV4, MockProviderV4, simulateReadableStream } from "ai/test";

import * as budgetHooks from "@/lib/plans/llm-budget-hooks";
import * as rateLimit from "@/lib/rate-limit/external-fetch";
import { SHOW_TICKET_TOOL } from "@/lib/chat/btw-tickets";
import { mockModulePreservingReal } from "../helpers/module-mock";

const MODEL_ID = "test/side-model";
const checkBudget = mock(async () => ({ canDispatch: true }));
const recordUsage = mock(async () => {});
const restores = [
  mockModulePreservingReal("@/lib/plans/llm-budget-hooks", budgetHooks, (real) => ({
    createLlmBudgetHooks: (input) =>
      real.createLlmBudgetHooks(input, { read: checkBudget as never, record: recordUsage }),
  })),
  // The lookup stops here, so no test reaches Ergon.
  mockModulePreservingReal("@/lib/rate-limit/external-fetch", rateLimit, {
    checkExternalFetchLimit: async () => ({ success: false, error: "limited" }),
  }),
];

afterAll(() => restores.forEach((restore) => restore()));

const { runBtwStream } = await import("@/lib/api/run-btw-stream");
const previousProvider = globalThis.AI_SDK_DEFAULT_PROVIDER;

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: 5, text: 5, reasoning: 0 },
};

function useModel(reply: (step: number) => "ticket" | string) {
  let step = 0;
  const model = new MockLanguageModelV4({
    doStream: async () => {
      const answer = reply(step);

      step += 1;

      return {
        stream: simulateReadableStream({
          chunks:
            answer === "ticket"
              ? [
                  {
                    type: "tool-call" as const,
                    toolCallId: `call-${step}`,
                    toolName: SHOW_TICKET_TOOL,
                    input: JSON.stringify({ id: "COA 1043" }),
                  },
                  {
                    type: "finish" as const,
                    finishReason: { unified: "tool-calls" as const, raw: "tool_calls" },
                    usage,
                  },
                ]
              : [
                  { type: "text-start" as const, id: "t" },
                  { type: "text-delta" as const, id: "t", delta: answer },
                  { type: "text-end" as const, id: "t" },
                  {
                    type: "finish" as const,
                    finishReason: { unified: "stop" as const, raw: "stop" },
                    usage,
                  },
                ],
        }),
      };
    },
  });

  globalThis.AI_SDK_DEFAULT_PROVIDER = new MockProviderV4({
    languageModels: { [MODEL_ID]: model },
  });

  return model;
}

const ask = () =>
  runBtwStream({
    sbUserId: "owner",
    clerkUserId: "clerk",
    modelId: MODEL_ID,
    effort: undefined,
    zeroDataRetention: false,
    snapshotText: "User: Plan the release.",
    messages: [{ role: "user", content: "Show me COA 1043" }],
  }).text();

beforeEach(() => {
  checkBudget.mockClear();
  recordUsage.mockClear();
});
afterEach(() => {
  globalThis.AI_SDK_DEFAULT_PROVIDER = previousProvider;
});

test("runs the lookup, streams its result to the client, then answers", async () => {
  useModel((step) => (step === 0 ? "ticket" : "Try again shortly."));
  const body = await ask();

  expect(body).toContain(`"toolName":"${SHOW_TICKET_TOOL}"`);
  expect(body).toContain('"code":"rate_limited"');
  expect(body).toContain("Try again");
});

test("checks the plan budget before every step, and the last step can only answer", async () => {
  const model = useModel((step) => (step < 3 ? "ticket" : "Done."));

  await ask();

  expect(model.doStreamCalls).toHaveLength(4);
  expect(checkBudget).toHaveBeenCalledTimes(4);
  expect(recordUsage).toHaveBeenCalledTimes(4);
  expect(model.doStreamCalls.map((call) => call.toolChoice?.type)).toEqual([
    "auto",
    "auto",
    "auto",
    "none",
  ]);
});
