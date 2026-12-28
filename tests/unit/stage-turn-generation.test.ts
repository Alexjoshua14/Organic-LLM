import { afterAll, expect, mock, test } from "bun:test";
import { MockLanguageModelV4, MockProviderV4 } from "ai/test";
import { tool } from "ai";
import { z } from "zod";

import { emptyStageState } from "@/lib/stage/schema";

const budgetHooks = { ...(await import("@/lib/plans/llm-budget-hooks")) };
const toolKit = { ...(await import("@/lib/llm/llm-tool-kit")) };
const checkBudget = mock(async () => ({}));
const recordUsage = mock(async () => undefined);
const search = mock(async () => "A relevant saved memory.");

mock.module("@/lib/plans/llm-budget-hooks", () => ({
  ...budgetHooks,
  createLlmBudgetHooks: () => ({ prepareStep: checkBudget, onStepFinish: recordUsage }),
}));
mock.module("@/lib/llm/llm-tool-kit", () => ({
  ...toolKit,
  createMemorySearchTool: () => tool({ inputSchema: z.object({}), execute: search }),
}));

const { generateStageTurn } = await import("@/lib/stage/agent");

afterAll(() => {
  mock.module("@/lib/plans/llm-budget-hooks", () => budgetHooks);
  mock.module("@/lib/llm/llm-tool-kit", () => toolKit);
});

test("Stage reserves its last model step for a reply after repeated memory searches", async () => {
  const state = emptyStageState();
  const reply = {
    reply: "Here’s what we discussed.",
    summary: "",
    designBrief: null,
    subagents: [],
    nextTier: "fast",
    view: null,
    captures: [],
    recall: null,
  };
  const usage = {
    inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 1, text: 1, reasoning: 0 },
  };
  let searches = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async ({ tools }) =>
      tools?.length
        ? {
            content: [
              {
                type: "tool-call",
                toolCallId: `search-${++searches}`,
                toolName: "search_memories",
                input: "{}",
              },
            ],
            finishReason: { unified: "tool-calls", raw: "tool_use" },
            usage,
            warnings: [],
          }
        : {
            content: [{ type: "text", text: JSON.stringify(reply) }],
            finishReason: { unified: "stop", raw: "end_turn" },
            usage,
            warnings: [],
          },
  });
  const previousProvider = globalThis.AI_SDK_DEFAULT_PROVIDER;

  try {
    globalThis.AI_SDK_DEFAULT_PROVIDER = new MockProviderV4({
      languageModels: { [state.nextModel]: model },
    });
    const result = await generateStageTurn({
      ownerId: "owner",
      clerkUserId: "clerk",
      state,
      message: "What did we discuss?",
      settings: { memory: true },
    });

    expect(result.reply).toBe(reply.reply);
    expect(search).toHaveBeenCalledTimes(3);
    expect(checkBudget).toHaveBeenCalledTimes(4);
    expect(recordUsage).toHaveBeenCalledTimes(4);
  } finally {
    globalThis.AI_SDK_DEFAULT_PROVIDER = previousProvider;
  }
});
