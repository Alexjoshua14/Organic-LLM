import type { UIMessage } from "ai";

import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { cleanup } from "@testing-library/react";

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
const { buildMessageDissection } = await import("@/lib/dissection/model");
const { render } = await import("@/tests/helpers/render");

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
        lastTurn: {
          inputTokens: 12_000,
          memoryTokens: 0,
          memoriesInjected: 0,
          contextMessageIds: ["a1", "u2"],
        },
        runtime: {
          deployment: "aetherion",
          sha: "89e5c90",
          version: "0.29.0",
          modelRoute: "anthropic/claude-sonnet-5.5",
          memory: "available",
          timeHourUtc: "2026-12-13T08:00Z",
        },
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
    adminFlag = false;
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
    // Runtime diagnostics are admin-only; non-admins must not see them.
    expect(queryByText("Runtime")).toBeNull();
    expect(queryByText("aetherion")).toBeNull();
    expect(queryByText("Subagent calls")).toBeNull();
  });

  test("admins see the runtime snapshot section", () => {
    adminFlag = true;
    const dissection = buildMessageDissection({
      message: reply,
      threadMessages: [history, prompt, reply],
    });
    const { getByText } = render(
      <MessageDissectionCard
        dissection={dissection}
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
