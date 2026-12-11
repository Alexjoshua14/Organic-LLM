import type { UIMessage } from "ai";

import { fireEvent } from "@testing-library/react";
import { describe, expect, mock, test } from "bun:test";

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
  test("closes on tap or a downward header swipe and keeps body gestures for scrolling", () => {
    const onClose = mock(() => {});
    const { getByRole, getByText } = render(
      <MessageDissectionCard
        dissection={buildMessageDissection({ message: reply, threadMessages: [reply] })}
        title={{ title: "Deeper take", source: "verbatim" }}
        onClose={onClose}
      />
    );
    const header = getByRole("heading", { name: "Deeper take" });
    const body = getByText("Messages in context");
    const touch = { identifier: 1, clientX: 100, clientY: 100 };

    function swipe(target: HTMLElement, clientX: number, clientY: number) {
      fireEvent.touchStart(target, { touches: [touch] });
      fireEvent.touchEnd(target, {
        touches: [],
        changedTouches: [{ ...touch, clientX, clientY }],
      });
    }

    swipe(body, 100, 180);
    swipe(header, 100, 20);
    swipe(header, 190, 180);
    swipe(header, 100, 125);
    expect(onClose).not.toHaveBeenCalled();

    swipe(header, 110, 180);
    fireEvent.click(getByRole("button", { name: "Close dissection (Esc)" }));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  test("opens with every drill-down closed: summaries only, details one click away", () => {
    const dissection = buildMessageDissection({
      message: reply,
      threadMessages: [history, prompt, reply],
    });
    const { container, getByText } = render(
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
  });
});
