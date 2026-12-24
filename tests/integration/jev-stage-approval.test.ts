import { afterAll, expect, mock, test } from "bun:test";
import { tool } from "ai";
import { convertArrayToReadableStream, MockLanguageModelV4, MockProviderV4 } from "ai/test";
import { z } from "zod";

import { mockModulePreservingReal } from "../helpers/module-mock";

import * as budget from "@/lib/plans/llm-budget-hooks";
import { emptyStageState } from "@/lib/stage/schema";

const input = { id: "COA-123", state: "In Review" };
const execute = mock(async () => ({ ok: true }));
const saveApproval = mock(async () => {});

// Respond imports the memory client even when memory is disabled for this turn.
mock.module("@/config/memory-qdrant-client", () => ({ getMemoryQdrantClient: () => ({}) }));
mock.module("@/lib/jev-stage/app-tools", () => ({
  JEV_APP_TOOL_INSTRUCTIONS: "",
  createJevAppTools: async () => ({
    ergon_save_issue: tool({
      inputSchema: z.object({ id: z.string(), state: z.string() }),
      execute,
    }),
  }),
}));
mock.module("@/lib/jev-stage/approvals", () => ({ saveJevApproval: saveApproval }));
afterAll(
  mockModulePreservingReal("@/lib/plans/llm-budget-hooks", budget, {
    createLlmBudgetHooks: () => ({ prepareStep: async () => ({}), onStepFinish: async () => {} }),
  })
);

const { streamJevRespond } = await import("@/lib/jev-stage/respond");

// Give Respond the same tool and the same proposal each time. Only user intent changes.
test.each([
  ["What would happen after I move COA-123 to In Review?", true],
  ["Could you update me on whether I can move COA-123 to In Review?", true],
  ["Move COA-123 to In Review.", false],
  ["Could you please move COA-123 to In Review?", false],
] as const)(
  "Respond checks approval before executing a proposal for %s",
  async (message, review) => {
    execute.mockClear();
    saveApproval.mockClear();
    const state = emptyStageState();
    const usage = {
      inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: 1, text: 1, reasoning: 0 },
    };
    const proposal = {
      type: "tool-call" as const,
      toolCallId: "call-1",
      toolName: "ergon_save_issue",
      input: JSON.stringify(input),
    };
    const finish = (unified: "stop" | "tool-calls") =>
      ({ type: "finish", finishReason: { unified, raw: undefined }, usage }) as const;
    const model = new MockLanguageModelV4({
      doStream: [
        { stream: convertArrayToReadableStream([proposal, finish("tool-calls")]) },
        { stream: convertArrayToReadableStream([finish("stop")]) },
      ],
    });
    const previous = globalThis.AI_SDK_DEFAULT_PROVIDER;

    try {
      globalThis.AI_SDK_DEFAULT_PROVIDER = new MockProviderV4({
        languageModels: { [state.nextModel]: model },
      });
      const result = await streamJevRespond({
        ownerId: "owner",
        clerkUserId: "clerk",
        requestId: "test",
        state,
        message,
        settings: { memory: false, webSearch: false },
        onDelta: () => {},
      });

      expect(execute).toHaveBeenCalledTimes(review ? 0 : 1);
      expect(result.approvalCount).toBe(review ? 1 : 0);
      expect(saveApproval).toHaveBeenCalledTimes(result.approvalCount);
      if (review) {
        expect(saveApproval).toHaveBeenCalledWith(
          "owner",
          expect.objectContaining({ toolName: "ergon_save_issue", input, request: message })
        );
      }
    } finally {
      globalThis.AI_SDK_DEFAULT_PROVIDER = previous;
    }
  }
);
