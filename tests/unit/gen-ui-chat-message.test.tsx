import { afterAll, afterEach, describe, expect, mock, test } from "bun:test";
import type { UIMessage } from "ai";
import { cleanup, fireEvent } from "@testing-library/react";

import * as ttsContext from "@/lib/context/tts-context";

import { installBrowserMedia } from "../helpers/browser-media";
import { mockModulePreservingReal } from "../helpers/module-mock";
import { render } from "../helpers/render";

import { ChatMessage } from "@/components/chat/chat-message";
import { RabbitHoleNodeCreationApproval } from "@/components/rabbit-holes/RabbitHoleNodeCreationApproval";
import { messagePartsToCopyMarkdown } from "@/lib/chat/message-copy-markdown";
import { FIXTURE_ANSWER_CARD, FIXTURE_RESTAURANT_CARD } from "@/lib/schemas/gen-ui/fixtures";
import { ChatAIActionEnum } from "@/types/ai";

const restoreMedia = installBrowserMedia();

afterAll(restoreMedia);

// Merged over the real module so the stub keeps `TTSProvider` and `useTTSOptional` for files
// loaded after this one. Deliberately not restored: other files register their own TTS stub at
// load time and rely on last-writer-wins, which restoring here breaks.
mockModulePreservingReal("@/lib/context/tts-context", ttsContext, {
  useTTSContext: () => ({
    speak: () => {},
    play: () => {},
    pause: () => {},
    stop: () => {},
    status: "ready" as const,
    currentText: null,
    audioRef: { current: null },
    deferPlaybackToUserGesture: false,
  }),
  TTSDockBar: () => null,
} as never);

mock.module("@/lib/user-settings", () => ({
  USER_SETTINGS_STORAGE_KEY: "organic-llm-user-settings",
  getSettings: () => ({
    fontId: "satoshi",
    ttsWholeMessage: true,
    zeroDataRetention: false,
    coalescenceMode: false,
    experimentalArcadiaMarkdownPreview: false,
    experimentalContextEffort: false,
    experimentalKnowledgeCapsuleTitles: false,
    contextEffortLevel: "quick",
  }),
}));

mock.module("@/hooks/use-assistant-tts-action", () => ({
  useAssistantTtsAction: () => ({
    handleSpeak: () => {},
    isProcessingThisClip: false,
    showOverlay: false,
  }),
}));

mock.module("@/lib/tts/pinned-to-speak", () => ({
  addPinnedFromChat: async () => {},
}));

afterEach(() => cleanup());

function assistantWithGenUiTool(
  state: "input-streaming" | "output-available",
  output?: { block: typeof FIXTURE_ANSWER_CARD }
): UIMessage {
  return {
    id: "msg-gen-ui",
    role: "assistant",
    parts: [
      {
        type: "dynamic-tool",
        toolName: "render_gen_ui",
        toolCallId: "tc-gen-ui",
        state,
        input:
          state === "input-streaming"
            ? { type: "answer-card", version: 1, title: "Streaming" }
            : {},
        output: output ?? {},
      },
    ],
  };
}

describe("ChatMessage render_gen_ui", () => {
  test("output-available renders answer card title", () => {
    const message = assistantWithGenUiTool("output-available", { block: FIXTURE_ANSWER_CARD });
    const { getByText } = render(<ChatMessage message={message} />);
    expect(getByText(FIXTURE_ANSWER_CARD.tldr)).toBeTruthy();
  });

  test("input-streaming shows loading skeleton", () => {
    const message = assistantWithGenUiTool("input-streaming");
    const { getByLabelText } = render(<ChatMessage message={message} />);
    expect(getByLabelText(/Loading structured response/i)).toBeTruthy();
  });
});

describe("ChatMessage gather_restaurant", () => {
  test("hides completed gather_restaurant output when restaurant card renders", () => {
    const message: UIMessage = {
      id: "msg-restaurant",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "gather_restaurant",
          toolCallId: "tc-gather",
          state: "output-available",
          input: { name: FIXTURE_RESTAURANT_CARD.name },
          output: { status: "resolved", block: FIXTURE_RESTAURANT_CARD },
        },
        {
          type: "dynamic-tool",
          toolName: "render_gen_ui",
          toolCallId: "tc-gen-ui",
          state: "output-available",
          input: {},
          output: { block: FIXTURE_RESTAURANT_CARD },
        },
      ],
    };

    const { getByText, queryByText, queryByRole } = render(<ChatMessage message={message} />);
    expect(getByText(FIXTURE_RESTAURANT_CARD.name)).toBeTruthy();
    expect(queryByText("gather_restaurant")).toBeNull();
    expect(queryByRole("region", { name: /Restaurant results/i })).toBeNull();
  });

  test("shows loading label while gather_restaurant is in flight", () => {
    const message: UIMessage = {
      id: "msg-restaurant-loading",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "gather_restaurant",
          toolCallId: "tc-gather",
          state: "input-available",
          input: { name: "Example Bistro" },
        },
      ],
    };

    const { getByText } = render(<ChatMessage message={message} />);
    expect(getByText("Looking up restaurant…")).toBeTruthy();
  });

  test("adjacent restaurant cards in one message render as a carousel", () => {
    const second = {
      ...FIXTURE_RESTAURANT_CARD,
      name: "Tartine Manufactory",
      heroImage: {
        ...FIXTURE_RESTAURANT_CARD.heroImage,
        url: "https://images.unsplash.com/photo-1555396273-367ea4eb4db5?auto=format&fit=crop&w=1200&q=80",
      },
    };
    const message: UIMessage = {
      id: "msg-restaurant-carousel",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "render_gen_ui",
          toolCallId: "tc-gen-ui-1",
          state: "output-available",
          input: {},
          output: { block: FIXTURE_RESTAURANT_CARD },
        },
        {
          type: "dynamic-tool",
          toolName: "render_gen_ui",
          toolCallId: "tc-gen-ui-2",
          state: "output-available",
          input: {},
          output: { block: second },
        },
      ],
    };

    const { getByRole, getByText } = render(<ChatMessage message={message} />);

    expect(getByRole("region", { name: /Restaurant results/i })).toBeTruthy();
    expect(getByText("1 of 2")).toBeTruthy();
    expect(getByText(FIXTURE_RESTAURANT_CARD.name)).toBeTruthy();
    expect(getByText("Tartine Manufactory")).toBeTruthy();
  });
});

function assistantWithReasoning(
  parts: Array<{ text: string; state: "streaming" | "done" }>
): UIMessage {
  return {
    id: "msg-reasoning",
    role: "assistant",
    parts: [
      ...parts.map((part) => ({ type: "reasoning" as const, ...part })),
      { type: "text", text: "Final answer.", state: "done" },
    ],
  };
}

describe("ChatMessage reasoning", () => {
  test("done reasoning with text renders one collapsed disclosure", () => {
    const message = assistantWithReasoning([
      { text: "First summary.", state: "done" },
      { text: "Second summary.", state: "done" },
    ]);
    const { getAllByRole, getByText } = render(<ChatMessage message={message} />);
    const triggers = getAllByRole("button", { name: /Reasoning/ });

    expect(triggers).toHaveLength(1);
    expect(triggers[0].getAttribute("aria-expanded")).toBe("false");
    expect(getByText("Final answer.")).toBeTruthy();
  });

  test("streaming reasoning with text shows one live disclosure", () => {
    const message = assistantWithReasoning([{ text: "Weighing options.", state: "streaming" }]);
    const { getAllByRole, container } = render(
      <ChatMessage aiActionPayload={{ action: ChatAIActionEnum.Reasoning }} message={message} />
    );

    expect(getAllByRole("button", { name: /Reasoning/ })).toHaveLength(1);
    // One burn label (its sr-only copy) — the tail action shimmer must not double it.
    const labels = [...container.querySelectorAll(".sr-only")].filter((el) =>
      el.textContent?.includes("Reasoning")
    );

    expect(labels).toHaveLength(1);
  });

  test("done reasoning without text renders nothing", () => {
    const message = assistantWithReasoning([{ text: "", state: "done" }]);
    const { queryByRole, queryByText } = render(<ChatMessage message={message} />);

    expect(queryByRole("button", { name: /Reasoning/ })).toBeNull();
    expect(queryByText(/Reasoning/)).toBeNull();
  });

  test("streaming reasoning without text keeps the shimmer label", () => {
    const message = assistantWithReasoning([{ text: "", state: "streaming" }]);
    const { queryByRole, container } = render(<ChatMessage message={message} />);

    expect(queryByRole("button", { name: /Reasoning/ })).toBeNull();
    expect(container.textContent).toContain("Reasoning");
  });
});

describe("ChatMessage OrganicToolCallPresence", () => {
  test("renders Organic marks for agent tools and the rabbit-hole glyph for rabbit holes", () => {
    const message: UIMessage = {
      id: "msg-organic-tools",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "dispatch_subagent",
          toolCallId: "tc-dispatch-lyra",
          state: "output-available",
          input: {
            agentId: "subagent-researcher",
            brief: "Synthesize speculative decoding benchmarks",
          },
          output: {
            success: true,
            agentId: "subagent-researcher",
            name: "Lyra",
            goalId: "goal-1",
          },
        },
        {
          type: "dynamic-tool",
          toolName: "worktable",
          toolCallId: "tc-worktable",
          state: "output-available",
          input: { op: "bundle" },
          output: { summary: "Packed 3 node summaries into worktable" },
        },
        {
          type: "dynamic-tool",
          toolName: "navigate_rabbit_hole_node",
          toolCallId: "tc-nav-node",
          state: "input-available",
          input: { title: "Tree Attention Verification" },
        },
      ],
    };

    const { getByText, container } = render(<ChatMessage message={message} />);

    expect(getByText("Dispatched to Lyra")).toBeTruthy();
    expect(getByText("Synthesize speculative decoding benchmarks")).toBeTruthy();
    expect(getByText("Crafting context bundle")).toBeTruthy();
    expect(getByText("Moving to a branch…")).toBeTruthy();
    expect(container.querySelectorAll("[data-organic-tool-presence]")).toHaveLength(3);
    expect(container.querySelectorAll('[role="img"][data-activity-state]')).toHaveLength(2);
    expect(
      container.querySelectorAll("[data-rabbit-hole-tool] .session-glyph").length
    ).toBeGreaterThan(0);
  });
});

function webSearchPart(state: "input-available" | "output-available") {
  return {
    type: "dynamic-tool" as const,
    toolName: "web_search",
    toolCallId: "search-1",
    state,
    input: { query: "vercel" },
    ...(state === "output-available"
      ? {
          output: {
            results: [
              { url: "https://a.example", title: "A" },
              { url: "https://b.example", title: "B" },
            ],
          },
        }
      : {}),
  } as UIMessage["parts"][number];
}

describe("ChatMessage rabbit-hole creation", () => {
  test("creation stays visible beside collapsed reasoning for current and historical messages", () => {
    const output = {
      ok: true,
      sessionId: "rabbit-session",
      nodeId: "root-node",
      title: "New exploration",
      status: "generating",
    };
    const current = {
      type: "dynamic-tool",
      toolName: "create_rabbit_hole",
      toolCallId: "rabbit-create",
      state: "output-available",
      input: { query: "space" },
      output,
    };
    const historical = {
      type: "tool-invocation",
      toolName: "create_rabbit_hole",
      toolInvocationId: "rabbit-create",
      state: "result",
      args: { query: "space" },
      result: output,
    };
    const message = (part: unknown): UIMessage => ({
      id: "rabbit-message",
      role: "assistant",
      parts: [
        { type: "reasoning", text: "Starting the exploration.", state: "done" },
        part as UIMessage["parts"][number],
        { type: "text", text: "Follow the new exploration.", state: "done" },
      ],
    });
    const view = render(<ChatMessage message={message(current)} />);
    expect(view.getByText(/Rabbit hole created/)).toBeTruthy();
    expect(view.getByRole("link", { name: "Open rabbit hole" }).getAttribute("href")).toBe(
      "/rabbitholes?sessionId=rabbit-session"
    );
    expect(view.queryByText("Starting the exploration.")).toBeNull();
    view.rerender(<ChatMessage message={message(historical)} />);
    expect(view.getByText(/Rabbit hole created/)).toBeTruthy();
    expect(view.getByRole("link", { name: "Open rabbit hole" })).toBeTruthy();
  });
});

describe("ChatMessage activity trail", () => {
  test("reasoning around a web search coalesces into one trail with its thought time", () => {
    const message: UIMessage = {
      id: "msg-trail",
      role: "assistant",
      metadata: { activityDurationsMs: { "0": 14_200 } },
      parts: [
        { type: "reasoning", text: "Checking the changelog.", state: "done" },
        webSearchPart("output-available"),
        { type: "step-start" },
        { type: "reasoning", text: "Comparing entries.", state: "done" },
        { type: "text", text: "The answer.", state: "done" },
      ],
    };
    const view = render(<ChatMessage message={message} />);
    const trigger = view.getByRole("button", { name: "Thought for 14s · searched 2 sources" });

    expect(view.getAllByRole("button", { expanded: false })).toContain(trigger);
    expect(view.queryByText("2 Search Results")).toBeNull();
    fireEvent.click(trigger);
    expect(view.getByText("2 Search Results")).toBeTruthy();
    expect(view.getByText("Comparing entries.")).toBeTruthy();
    expect(view.getByText("The answer.")).toBeTruthy();
  });

  test("a presentational tool stays inline while the summaries share a disclosure", () => {
    const message: UIMessage = {
      id: "msg-split",
      role: "assistant",
      parts: [
        { type: "reasoning", text: "Plan.", state: "done" },
        {
          type: "dynamic-tool",
          toolName: "render_gen_ui",
          toolCallId: "gen-1",
          state: "output-available",
          input: {},
          output: { block: FIXTURE_ANSWER_CARD },
        },
        { type: "reasoning", text: "Follow-up.", state: "done" },
      ],
    };
    const view = render(<ChatMessage message={message} />);

    const trigger = view.getByRole("button", { name: "Reasoning" });
    const card = view.getByText(FIXTURE_ANSWER_CARD.tldr);

    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(view.queryByText("Follow-up.")).toBeNull();
    fireEvent.click(trigger);
    expect(view.getByText("Plan.")).toBeTruthy();
    expect(view.getByText("Follow-up.")).toBeTruthy();
    expect(view.getByText(FIXTURE_ANSWER_CARD.tldr)).toBe(card);
    expect(card.closest(".chat-reasoning")).toBeNull();
  });

  test("keeps the same open row through Ergon, a second live summary and completion", () => {
    const first = {
      type: "reasoning",
      text: "**Plan**\n\nRead the issue.",
      state: "done",
    } as const;
    const read = {
      type: "tool-ergon_list_issues",
      toolCallId: "read",
      state: "output-available",
      input: { project: "Atlas" },
      output: { issues: [{ id: "ATLAS-4", title: "Star chart" }] },
    } as const;
    const second = {
      type: "reasoning",
      text: "## Results\n\n- One match",
      state: "streaming",
    } as const;
    const reply = (parts: UIMessage["parts"], activityDurationsMs?: Record<number, number>) => (
      <ChatMessage
        message={{ id: "stream", role: "assistant", parts, metadata: { activityDurationsMs } }}
        showActions={false}
      />
    );
    const view = render(reply([{ ...first, state: "streaming" }]));
    const trigger = view.getByRole("button", { name: "Reasoning in progress" });

    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);
    const firstHeading = view.getByText("Plan", { selector: "strong" });

    view.rerender(reply([first, read], { 0: 8_000 }));
    expect(view.getByRole("button", { name: "Thought for 8s" })).toBe(trigger);
    const details = view.getByRole("button", { name: /Activity trace for Ergon/ });
    fireEvent.click(details);

    const prefix: UIMessage["parts"] = [first, read, { type: "step-start" }];
    view.rerender(reply([...prefix, second], { 0: 8_000 }));
    expect(view.getByRole("button", { name: "Reasoning in progress" })).toBe(trigger);
    expect(trigger.textContent).toContain("Results");
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(view.container.querySelector(".processing-text-burn")).toBeNull();
    expect(view.getByText("Plan")).toBe(firstHeading);

    view.rerender(
      reply(
        [
          ...prefix,
          { ...second, text: second.text + " found.", state: "done" },
          { type: "text", text: "The answer.", state: "done" },
        ],
        { 0: 8_000, 1: 12_000 }
      )
    );
    expect(view.getByRole("button", { name: "Thought for 20s" })).toBe(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    expect(view.getByText("Plan")).toBe(firstHeading);
    expect(firstHeading.tagName).toBe("STRONG");
    expect(view.getByRole("heading", { name: "Results" }).tagName).toBe("H2");
    expect(view.getByText("One match found.").tagName).toBe("LI");
    expect(view.container.querySelectorAll(".chat-reasoning")).toHaveLength(1);
    expect(view.getByRole("button", { name: /Activity trace for Ergon/ })).toBe(details);
    expect(details.getAttribute("aria-expanded")).toBe("true");
    expect(details.closest(".chat-reasoning")).toBeNull();
    expect(view.getByText("The answer.").closest(".chat-reasoning")).toBeNull();
    fireEvent.click(trigger);
    expect(view.queryByText("One match found.")).toBeNull();
    expect(view.getByText(/Star chart/)).toBeTruthy();
  });

  test("historical summaries stay ordered and private across text, legacy tools and approval", () => {
    const message: UIMessage = {
      id: "history",
      role: "assistant",
      parts: [
        { type: "reasoning", text: "First.", providerMetadata: { vendor: { hidden: "Private" } } },
        { type: "text", text: "Update." },
        {
          type: "tool-invocation",
          toolInvocationId: "old",
          toolName: "ergon_list_issues",
          state: "result",
          args: {},
          result: { issues: [] },
        } as unknown as UIMessage["parts"][number],
        { type: "reasoning", text: "Second." },
        {
          type: "tool-generate_rabbit_hole_node",
          toolCallId: "approval",
          state: "approval-requested",
          approval: { id: "approval" },
          input: { query: "Explore the stars" },
        },
        { type: "reasoning", text: "Third." },
        { type: "text", text: "Answer." },
      ],
    };
    const view = render(
      <>
        <ChatMessage message={message} showActions={false} />
        <RabbitHoleNodeCreationApproval
          addToolApprovalResponse={async () => {}}
          messages={[message]}
          session={null}
        />
      </>
    );
    const trigger = view.getByRole("button", { name: "Reasoning" });
    const confirm = view.getByRole("button", { name: "Confirm" });

    expect(view.queryByText("First.")).toBeNull();
    expect(view.container.querySelector("[data-connector='ergon']")).toBeTruthy();
    expect(messagePartsToCopyMarkdown(message.parts)).toBe("Update.\n\nAnswer.");
    fireEvent.click(trigger);
    expect(
      [...view.container.querySelectorAll(".chat-reasoning__prose")].map((p) => p.textContent)
    ).toEqual(["First.", "Second.", "Third."]);
    expect(view.container.textContent).not.toContain("Private");
    expect(view.getByRole("button", { name: "Confirm" })).toBe(confirm);
    expect(view.container.textContent).toMatch(/Update\.[\s\S]*Ergon[\s\S]*Answer\./);
  });

  test("expansion belongs to one message and does not leak when a slot is reused", () => {
    const first = assistantWithReasoning([{ text: "Earlier.", state: "done" }]);
    const next = { ...assistantWithReasoning([{ text: "Later.", state: "done" }]), id: "later" };
    const rows = (message: UIMessage) => (
      <>
        <ChatMessage message={message} showActions={false} />
        <ChatMessage message={next} showActions={false} />
      </>
    );
    const view = render(rows(first));
    const [earlier, later] = view.getAllByRole("button", { name: "Reasoning" });
    fireEvent.click(earlier);
    expect(view.getByText("Earlier.")).toBeTruthy();
    expect(later.getAttribute("aria-expanded")).toBe("false");
    view.rerender(rows({ ...first, id: "replacement" }));
    expect(view.queryByText("Earlier.")).toBeNull();
    expect(view.getAllByRole("button", { name: "Reasoning", expanded: false })).toHaveLength(2);
  });

  test("a live trail owns the status; no duplicate tail shimmer", () => {
    const message: UIMessage = {
      id: "msg-live",
      role: "assistant",
      parts: [
        { type: "reasoning", text: "**Planning the search**", state: "done" },
        webSearchPart("input-available"),
      ],
    };
    const view = render(
      <ChatMessage
        aiActionPayload={{ action: ChatAIActionEnum.Tool, message: "Using tool: web_search" }}
        message={message}
      />
    );
    const trigger = view.getByRole("button", { name: /Reasoning in progress/ });

    expect(trigger.textContent).toContain("Searching the web");
    expect(view.container.querySelector(".processing-text-burn")).toBeNull();
  });

  test("collapsing a trail releases pins inside it", () => {
    const message: UIMessage = {
      id: "msg-pin",
      role: "assistant",
      parts: [
        { type: "reasoning", text: "Looking.", state: "done" },
        webSearchPart("output-available"),
        { type: "text", text: "Done.", state: "done" },
      ],
    };
    const view = render(<ChatMessage message={message} />);
    const trigger = view.getByRole("button", { name: "Searched 2 sources" });

    fireEvent.click(trigger);
    fireEvent.click(view.getByRole("button", { name: "Pin tool output" }));
    expect(view.getByRole("button", { name: "Unpin tool output" })).toBeTruthy();
    fireEvent.click(trigger);
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(trigger);
    expect(view.getByRole("button", { name: "Pin tool output" })).toBeTruthy();
  });
});
