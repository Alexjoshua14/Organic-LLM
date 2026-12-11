import type { UIMessage } from "ai";

import { expect, test } from "bun:test";
import { MockLanguageModelV4 } from "ai/test";

import { generateText } from "../../node_modules/ai/src/generate-text/generate-text";
import { convertToModelMessages } from "../../node_modules/ai/src/ui/convert-to-model-messages";
import { convertChatModelMessages } from "@/lib/api/chat-model-messages";

test("a follow-up carries confirmed Ergon results and pairs an interrupted write without replaying it", async () => {
  const history: UIMessage[] = [
    { id: "user", role: "user", parts: [{ type: "text", text: "Add an issue." }] },
    {
      id: "assistant",
      role: "assistant",
      parts: [
        {
          type: "tool-ergon_list_issues",
          toolCallId: "search",
          state: "output-available",
          input: {},
          output: { issues: [{ id: "ATLAS-4" }] },
        },
        {
          type: "tool-ergon_save_issue",
          toolCallId: "interrupted",
          state: "input-available",
          input: { title: "Map the observatory" },
        },
        {
          type: "tool-ergon_save_issue",
          toolCallId: "partial",
          state: "input-streaming",
        },
      ],
    },
    { id: "follow-up", role: "user", parts: [{ type: "text", text: "Continue." }] },
  ];
  const model = new MockLanguageModelV4({
    doGenerate: {
      content: [{ type: "text", text: "I’ll check which writes landed." }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 5, text: 5, reasoning: 0 },
      },
      warnings: [],
    },
  });

  await expect(
    generateText({ model, messages: await convertToModelMessages(history), maxRetries: 0 })
  ).rejects.toThrow("Tool result is missing for tool call interrupted");

  const result = await generateText({ model, messages: await convertChatModelMessages(history) });
  expect(result.text).toContain("which writes landed");
  expect(model.doGenerateCalls).toHaveLength(1);
  const prompt = JSON.stringify(model.doGenerateCalls[0].prompt);

  expect(prompt).toContain("ATLAS-4");
  expect(prompt).toContain("Its outcome is unconfirmed");
  expect(prompt).toContain("Check Ergon to see whether the change already happened");
  expect(prompt).toContain("Ask the user before attempting an unconfirmed write again");
  expect(prompt).not.toContain('"toolCallId":"partial"');
  expect(history[1].parts[1]).toMatchObject({ state: "input-available" });
});
