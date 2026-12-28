import type { ModelMessage, UIMessage } from "ai";

import { expect, test } from "bun:test";
import { MockLanguageModelV4 } from "ai/test";

import { generateText } from "../../node_modules/ai/src/generate-text/generate-text";
import { convertToModelMessages } from "../../node_modules/ai/src/ui/convert-to-model-messages";
import { convertChatModelMessages } from "@/lib/api/chat-model-messages";
import { withoutSignedThinking } from "@/lib/llm/signed-thinking";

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

const claudeThinking = {
  type: "reasoning" as const,
  text: "Weigh the two routes.",
  state: "done" as const,
  providerMetadata: { anthropic: { signature: "signed-against-the-old-prompt" } },
};

test("a follow-up drops Claude's signed thinking and keeps other providers' reasoning", async () => {
  const history: UIMessage[] = [
    { id: "u1", role: "user", parts: [{ type: "text", text: "Which route?" }] },
    {
      id: "a1",
      role: "assistant",
      parts: [
        claudeThinking,
        {
          type: "reasoning",
          text: "",
          providerMetadata: { bedrock: { redactedData: "opaque" } },
        },
        { type: "text", text: "Take the coast road." },
      ],
    },
    { id: "u2", role: "user", parts: [{ type: "text", text: "Why?" }] },
    {
      id: "a2",
      role: "assistant",
      parts: [
        {
          type: "reasoning",
          text: "Compare times.",
          providerMetadata: { openai: { itemId: "rs_1", reasoningEncryptedContent: "enc" } },
        },
        {
          type: "text",
          text: "It is shorter.",
          providerMetadata: { google: { thoughtSignature: "gemini" } },
        },
      ],
    },
    { id: "u3", role: "user", parts: [{ type: "text", text: "By how much?" }] },
  ];
  const messages = await convertChatModelMessages(history);
  const sent = JSON.stringify(messages);

  expect(sent).not.toContain("signed-against-the-old-prompt");
  expect(sent).not.toContain("opaque");
  expect(sent).toContain("Take the coast road.");
  expect(sent).toContain("reasoningEncryptedContent");
  expect(sent).toContain("thoughtSignature");
  // The saved thread still has it, so the reasoning panel keeps working.
  expect(history[1].parts[0]).toBe(claudeThinking);
});

test("a Gemini follow-up keeps the thought signature on the original Gen UI call", async () => {
  const block = {
    type: "measure",
    version: 1,
    title: "Range",
    domain: { min: 0, max: 10 },
    rows: [{ id: "a", label: "A", range: [2, 5] }],
  };
  const messages = await convertChatModelMessages([
    { id: "u1", role: "user", parts: [{ type: "text", text: "Show the range." }] },
    {
      id: "a1",
      role: "assistant",
      parts: [
        {
          type: "tool-render_gen_ui",
          toolCallId: "chart",
          state: "output-available",
          input: { block },
          output: { block },
          callProviderMetadata: { google: { thoughtSignature: "chart-signature" } },
        },
      ],
    },
    { id: "u2", role: "user", parts: [{ type: "text", text: "What were the limits?" }] },
  ]);

  expect(messages[1]).toMatchObject({
    role: "assistant",
    content: [
      {
        type: "tool-call",
        toolCallId: "chart",
        input: { block },
        providerOptions: { google: { thoughtSignature: "chart-signature" } },
      },
    ],
  });
  expect(messages[2]).toMatchObject({
    role: "tool",
    content: [{ type: "tool-result", toolCallId: "chart" }],
  });
});

test("a turn that stopped while still thinking is left out instead of sent empty", async () => {
  const messages = await convertChatModelMessages([
    { id: "u1", role: "user", parts: [{ type: "text", text: "Which route?" }] },
    { id: "a1", role: "assistant", parts: [claudeThinking] },
    { id: "u2", role: "user", parts: [{ type: "text", text: "Still there?" }] },
  ]);

  expect(messages.map((message) => message.role)).toEqual(["user", "user"]);
});

test("history without signed thinking is passed through as is", () => {
  const messages: ModelMessage[] = [{ role: "assistant", content: [{ type: "text", text: "Hi" }] }];

  expect(withoutSignedThinking(messages)).toBe(messages);
});
