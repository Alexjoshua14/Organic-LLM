import type { UIMessage } from "ai";

import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { cleanup, fireEvent } from "@testing-library/react";

import * as admin from "@/hooks/use-is-admin";

let adminFlag: boolean | null = false;

let restoreAdmin: () => void;

beforeEach(() => {
  const stub = spyOn(admin, "useIsAdmin").mockImplementation(() => adminFlag);
  restoreAdmin = () => stub.mockRestore();
});

afterEach(() => {
  cleanup();
  restoreAdmin();
  adminFlag = false;
});

const { MessageDissectionCard } = await import(
  "@/components/chat/dissection/message-dissection-card"
);
const { MessageDissectionLayer } = await import(
  "@/components/chat/dissection/message-dissection-layer"
);
const { buildMessageDissection } = await import("@/lib/dissection/model");
const { render } = await import("@/tests/helpers/render");

const budgetData = {
  modelId: "anthropic/claude-sonnet-5.5",
  contextWindowTokens: 1_000_000,
  reservedOutputTokens: 8_000,
  inputBudgetTokens: 992_000,
  nextSubmitTokens: 18_800,
  remainingInputTokens: 973_200,
  fillRatio: 0.019,
  contextMessageLimit: 50,
  packedMessageCount: 1,
  totalThreadMessages: 2,
  includesRollingSummary: false,
  segments: [{ id: "tool_output", label: "Tool outputs", tokens: 10_000, color: "red" }],
  activeToolNames: ["web_search"],
  lastTurn: {
    inputTokens: 18_800,
    memoryTokens: 0,
    memoriesInjected: 0,
    contextMessageIds: ["a1", "u2"],
    usage: {
      inputTokens: 51_400,
      cachedInputTokens: 20_000,
      cacheWriteTokens: 1_200,
      outputTokens: 800,
      costUsd: 0.1304,
      costSource: "gateway" as const,
      modelCalls: 1,
      complete: true,
    },
  },
  runtime: {
    deployment: "aetherion",
    sha: "89e5c90",
    version: "0.29.0",
    modelRoute: "anthropic/claude-sonnet-5.5",
    memory: "available",
    timeHourUtc: "2026-12-13T08:00Z",
  },
};

const reply: UIMessage = {
  id: "a2",
  role: "assistant",
  parts: [
    { type: "text", text: "Deeper take." },
    {
      type: "data-context-budget",
      id: "context-budget",
      data: budgetData,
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

function dissectionFor(message: UIMessage = reply, thread: UIMessage[] = [history, prompt, reply]) {
  return buildMessageDissection({ message, threadMessages: thread });
}

describe("dissection layer", () => {
  test.each([
    { layout: "chat", overlayComposer: false, clearance: "pb-12" },
    { layout: "Arcadia", overlayComposer: true, clearance: "pb-inset-sm" },
  ])(
    "measures inside the $layout stage and clears the dock and header",
    ({ overlayComposer, clearance }) => {
      const { container } = render(
        <MessageDissectionLayer
          messageId={reply.id}
          messages={[reply]}
          overlayComposer={overlayComposer}
          phase="open"
          stageRef={{ current: null }}
          threadId={undefined}
          onClosed={() => {}}
          onRequestClose={() => {}}
        />
      );

      // JSDOM has no layout. Guard the constraints on the box the spring actually measures.
      const column = container.querySelector("[data-dissection-layer] > [aria-hidden]");

      expect(column?.classList.contains("inset-0")).toBe(true);
      expect(column?.className).not.toContain("--arcadia-composer-height");
      expect(column?.classList.contains(clearance)).toBe(true);
      expect(column?.className).toContain("safe-area-inset-top");
      expect(column?.classList.contains("md:pt-16")).toBe(true);
      expect(column?.firstElementChild?.classList.contains("h-full")).toBe(true);
    }
  );
});

describe("dissection card", () => {
  test("closes on tap or a downward header swipe and keeps body gestures for scrolling", () => {
    const onClose = mock(() => {});
    const { getByRole, getByText } = render(
      <MessageDissectionCard
        dissection={dissectionFor()}
        title={{ title: "Deeper take", source: "verbatim" }}
        onClose={onClose}
      />
    );
    const header = getByRole("heading", { name: "Deeper take" });
    const body = getByText(/Tokenizer estimate/);
    let id = 0;

    function swipe(target: HTMLElement, clientX: number, clientY: number) {
      const touch = { identifier: id++, clientX: 100, clientY: 100, target } as unknown as Touch;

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
    adminFlag = false;
    const { container, getByText, queryByText } = render(
      <MessageDissectionCard
        dissection={dissectionFor()}
        title={{ title: "Deeper take", source: "verbatim" }}
        onClose={() => {}}
      />
    );

    expect(container.querySelectorAll("details").length).toBeGreaterThanOrEqual(2);
    expect(container.querySelectorAll("details[open]")).toHaveLength(0);
    expect(getByText(/most from Web search/)).toBeTruthy();
    expect(getByText(/2 messages went in/)).toBeTruthy();
    expect(queryByText("Runtime")).toBeNull();
    expect(queryByText("aetherion")).toBeNull();
    expect(queryByText("Subagent calls")).toBeNull();
  });

  test("separates the tokenizer estimate from provider totals and shows Gateway cost only", () => {
    const { getByText, getAllByText, queryByText } = render(
      <MessageDissectionCard
        dissection={dissectionFor()}
        title={{ title: "Deeper take", source: "verbatim" }}
        onClose={() => {}}
      />
    );

    expect(getByText("Context estimate")).toBeTruthy();
    expect(getByText(/Tokenizer estimate/)).toBeTruthy();
    expect(getByText(/Estimated 18.8k before send/)).toBeTruthy();
    expect(getByText(/51.4k input/)).toBeTruthy();
    expect(getByText("Measured tokens and cost")).toBeTruthy();
    expect(getByText("Total input")).toBeTruthy();
    expect(getByText("Fresh input")).toBeTruthy();
    expect(getByText("Cache reads")).toBeTruthy();
    expect(getByText("Cache writes")).toBeTruthy();
    expect(getAllByText("$0.1304").length).toBeGreaterThanOrEqual(1);
    expect(queryByText(/split at list prices/i)).toBeNull();
    expect(queryByText(/Estimated at list prices/i)).toBeNull();
  });

  test("says Gateway cost is unavailable instead of showing a list-price estimate", () => {
    const estimatedReply: UIMessage = {
      ...reply,
      parts: [
        { type: "text", text: "Deeper take." },
        {
          type: "data-context-budget",
          id: "context-budget",
          data: {
            ...budgetData,
            lastTurn: {
              ...budgetData.lastTurn,
              usage: {
                inputTokens: 9_010,
                cachedInputTokens: 0,
                outputTokens: 200,
                costUsd: 0.154,
                costSource: "estimate" as const,
                modelCalls: 3,
                complete: true,
              },
            },
          },
        } as never,
      ],
    };
    const { getByText, getAllByText, queryByText } = render(
      <MessageDissectionCard
        dissection={dissectionFor(estimatedReply, [history, prompt, estimatedReply])}
        title={{ title: "Deeper take", source: "verbatim" }}
        onClose={() => {}}
      />
    );

    expect(getAllByText(/3 model calls/).length).toBeGreaterThanOrEqual(1);
    expect(getByText(/Unavailable — the Gateway did not report a billed amount/)).toBeTruthy();
    expect(queryByText("$0.154")).toBeNull();
    expect(queryByText(/~$0/)).toBeNull();
  });

  test("admins see the runtime snapshot section", () => {
    adminFlag = true;
    const { getByText } = render(
      <MessageDissectionCard
        dissection={dissectionFor()}
        title={{ title: "Deeper take", source: "verbatim" }}
        onClose={() => {}}
      />
    );

    expect(getByText("Runtime")).toBeTruthy();
    expect(getByText("aetherion")).toBeTruthy();
    expect(getByText("89e5c90")).toBeTruthy();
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

    hidden.unmount();
    adminFlag = true;
    const admin = render(
      <MessageDissectionCard
        dissection={dissection}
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
