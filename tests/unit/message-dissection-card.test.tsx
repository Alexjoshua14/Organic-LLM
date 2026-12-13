import type { UIMessage } from "ai";

import { describe, expect, test } from "bun:test";

import { MessageDissectionCard } from "@/components/chat/dissection/message-dissection-card";
import { buildMessageDissection } from "@/lib/dissection/model";
import { render } from "@/tests/helpers/render";

const reply: UIMessage = {
  id: "a2",
  role: "assistant",
  parts: [
    { type: "text", text: "Deeper take." },
    {
      type: "data-context-budget",
      id: "context-budget",
      data: {
        modelId: "anthropic/claude-sonnet-5.5",
        contextWindowTokens: 1_000_000,
        reservedOutputTokens: 8_000,
        inputBudgetTokens: 992_000,
        nextSubmitTokens: 12_000,
        remainingInputTokens: 980_000,
        fillRatio: 0.012,
        contextMessageLimit: 50,
        packedMessageCount: 1,
        totalThreadMessages: 2,
        includesRollingSummary: false,
        segments: [{ id: "tool_output", label: "Tool outputs", tokens: 10_000, color: "red" }],
        activeToolNames: ["web_search"],
        lastTurn: { inputTokens: 12_000, memoryTokens: 0, memoriesInjected: 0, contextMessageIds: ["a1", "u2"] },
      },
    } as never,
  ],
};
const history: UIMessage = {
  id: "a1",
  role: "assistant",
  parts: [
    {
      type: "tool-web_search",
      toolCallId: "t1",
      state: "output-available",
      input: { query: "q" },
      output: { results: "y".repeat(4000) },
    } as never,
  ],
};
const prompt: UIMessage = { id: "u2", role: "user", parts: [{ type: "text", text: "Go deeper" }] };

describe("dissection card", () => {
  test("opens with every drill-down closed: summaries only, details one click away", () => {
    const dissection = buildMessageDissection({
      message: reply,
      threadMessages: [history, prompt, reply],
    });
    const { container, getByText, queryByText } = render(
      <MessageDissectionCard
        dissection={dissection}
        title={{ title: "Deeper take", source: "verbatim" }}
        onClose={() => {}}
      />
    );

    expect(container.querySelectorAll("details").length).toBeGreaterThanOrEqual(2);
    expect(container.querySelectorAll("details[open]")).toHaveLength(0);
    expect(getByText(/most from Web search/)).toBeTruthy();
    expect(getByText(/2 messages went in/)).toBeTruthy();
    expect(queryByText("Subagent calls")).toBeNull();
  });

  test("admins see assembled worker-call diagnostics; everyone else does not", () => {
    const withDispatch: UIMessage = {
      ...reply,
      parts: [
        ...reply.parts,
        {
          type: "tool-dispatch_subagent",
          toolCallId: "d1",
          state: "output-available",
          input: { brief: "SECRET BRIEF" },
          output: {
            success: true,
            dryRun: true,
            name: "Reed",
            call: {
              model: { id: "google/gemini-4-neon", name: "Gemini 4 Neon" },
              effort: "high",
              tools: { effective: ["read_context_item"], withheld: ["web_search"], callable: true },
              memories: [{ ref: "memory:m-9", text: "PRIVATE MEMORY" }],
              cost: { estimatedInputTokens: 400, estimatedColdCostUsd: 0.01 },
              reservation: { status: "would_reserve", ceilingUsd: 0.25 },
              omissions: ["Memory is off for this turn, so no memories were retrieved."],
            },
          },
        } as never,
      ],
    };
    const dissection = buildMessageDissection({
      message: withDispatch,
      threadMessages: [history, prompt, withDispatch],
    });
    const hidden = render(
      <MessageDissectionCard
        dissection={dissection}
        title={{ title: "Deeper take", source: "verbatim" }}
        onClose={() => {}}
      />
    );

    expect(hidden.queryByText("Subagent calls")).toBeNull();
    expect(JSON.stringify(dissection.dispatchCalls)).not.toContain("PRIVATE MEMORY");
    expect(JSON.stringify(dissection.dispatchCalls)).not.toContain("SECRET BRIEF");

    const admin = render(
      <MessageDissectionCard
        dissection={dissection}
        isAdmin
        title={{ title: "Deeper take", source: "verbatim" }}
        onClose={() => {}}
      />
    );

    expect(admin.getByText("Subagent calls")).toBeTruthy();
    expect(admin.getByText(/Reed · sized only · Gemini 4 Neon/)).toBeTruthy();
    expect(admin.queryByText("PRIVATE MEMORY")).toBeNull();
    expect(admin.container.querySelectorAll("details[open]")).toHaveLength(0);
  });
});
