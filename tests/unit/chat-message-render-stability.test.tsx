import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import type { UIMessage } from "ai";
import { cleanup, fireEvent } from "@testing-library/react";
import type { ComponentProps } from "react";

import { ChatMessage } from "@/components/chat/chat-message";
import { mockModulePreservingReal } from "../helpers/module-mock";
import { render } from "../helpers/render";

import * as mermaidDiagram from "@/components/blog/mermaid-diagram";
import * as toolResultInline from "@/components/chat/tool-result-inline";
import * as ttsContext from "@/lib/context/tts-context";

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

// Every finished tool card renders exactly one inline row, so row renders count card renders.
let cardRenders = 0;

mockModulePreservingReal("@/components/chat/tool-result-inline", toolResultInline, (real) => ({
  ToolResultInlineRow: (props: ComponentProps<typeof real.ToolResultInlineRow>) => {
    cardRenders += 1;

    return real.ToolResultInlineRow(props);
  },
}));

// The real diagram loads mermaid; a stub that counts renders is enough to see re-renders.
let diagramRenders = 0;

mockModulePreservingReal("@/components/blog/mermaid-diagram", mermaidDiagram, {
  MermaidDiagram: () => {
    diagramRenders += 1;

    return null;
  },
});

beforeEach(() => {
  cardRenders = 0;
  diagramRenders = 0;
});
afterEach(() => cleanup());

const CHUNKS = 10;

type Part = UIMessage["parts"][number];

const webSearch: Part = {
  type: "tool-web_search",
  toolCallId: "call-search",
  state: "output-available",
  input: { query: "orchards" },
  output: {
    results: [
      { title: "Orchard guide", url: "https://example.com/orchards", text: "Apples and pears." },
    ],
  },
};

const mermaid: Part = {
  type: "tool-make_mermaid_diagram",
  toolCallId: "call-mermaid",
  state: "output-error",
  input: { code: "graph TD; A-->B" },
  errorText: "Diagram generation failed.",
};

const generic: Part = {
  type: "tool-lookup_orchard",
  toolCallId: "call-generic",
  state: "output-available",
  input: { name: "Cox" },
  output: { variety: "Cox", notes: ["crisp", "sweet"] },
};

function streamingMessage(finished: Part, length: number): UIMessage {
  return {
    id: "streaming",
    role: "assistant",
    parts: [finished, { type: "text", text: "x".repeat(length), state: "streaming" }],
  };
}

/** The SDK clones the whole message, every part included, for each chunk it writes. */
function nextChunk(finished: Part, length: number): UIMessage {
  return structuredClone(streamingMessage(finished, length));
}

describe("AIMessage tool card render stability", () => {
  test.each([
    // Process tools such as web search sit in an activity trail that renders once opened.
    ["web search result", webSearch, true],
    ["mermaid acknowledgement", mermaid, false],
    ["generic tool result", generic, false],
  ])("a finished %s does not re-render for each streamed chunk", (_name, finished, inTrail) => {
    const view = render(<ChatMessage message={streamingMessage(finished, 1)} />);

    if (inTrail) {
      cardRenders = 0;
      fireEvent.click(view.container.querySelector(".chat-reasoning__trigger") as HTMLElement);
    }
    const first = cardRenders;

    expect(first).toBe(1);

    for (let i = 2; i <= CHUNKS + 1; i += 1) {
      view.rerender(<ChatMessage message={nextChunk(finished, i)} />);
    }

    expect(view.container.textContent).toContain("x".repeat(CHUNKS + 1));
    expect(cardRenders).toBe(first);
  });

  test("pinning a finished card still toggles it, and only that card re-renders", () => {
    const message = (length: number): UIMessage => ({
      id: "streaming",
      role: "assistant",
      parts: [
        mermaid,
        generic,
        { type: "text", text: "x".repeat(length), state: "streaming" },
      ],
    });
    const view = render(<ChatMessage message={structuredClone(message(1))} />);

    expect(view.getAllByRole("button", { name: "Pin tool output" })).toHaveLength(2);
    cardRenders = 0;

    fireEvent.click(view.getAllByRole("button", { name: "Pin tool output" })[0]);

    expect(view.getAllByRole("button", { name: "Unpin tool output" })).toHaveLength(1);
    expect(view.getAllByRole("button", { name: "Pin tool output" })).toHaveLength(1);
    // Only the pinned card re-renders; the other keeps its props.
    expect(cardRenders).toBe(1);

    // The callback captured before later chunks must still toggle the right card.
    view.rerender(<ChatMessage message={structuredClone(message(5))} />);
    expect(view.getAllByRole("button", { name: "Unpin tool output" })).toHaveLength(1);
    cardRenders = 0;
    for (let i = 6; i <= CHUNKS + 5; i += 1) {
      view.rerender(<ChatMessage message={structuredClone(message(i))} />);
    }
    expect(cardRenders).toBe(0);

    fireEvent.click(view.getByRole("button", { name: "Unpin tool output" }));
    expect(view.getAllByRole("button", { name: "Pin tool output" })).toHaveLength(2);
  });

  test("a finished mermaid diagram renders once while later chunks stream", () => {
    const diagram: Part = {
      type: "tool-make_mermaid_diagram",
      toolCallId: "call-diagram",
      state: "output-available",
      input: { code: "graph TD; A-->B" },
      output: { success: true, overviewCode: "graph TD; A-->B", title: "Flow" },
    };
    const view = render(<ChatMessage message={streamingMessage(diagram, 1)} />);

    expect(diagramRenders).toBe(1);
    expect(cardRenders).toBe(1);

    for (let i = 2; i <= CHUNKS + 1; i += 1) {
      view.rerender(<ChatMessage message={nextChunk(diagram, i)} />);
    }

    expect(view.container.textContent).toContain("x".repeat(CHUNKS + 1));
    expect(diagramRenders).toBe(1);
    expect(cardRenders).toBe(1);

    // A changed diagram still re-renders.
    const changed = {
      ...diagram,
      output: { success: true, overviewCode: "graph TD; A-->C", title: "Flow" },
    } as Part;

    view.rerender(<ChatMessage message={nextChunk(changed, CHUNKS + 2)} />);
    expect(diagramRenders).toBe(2);
  });

  test("a finished card re-renders when its output changes", () => {
    const view = render(<ChatMessage message={streamingMessage(generic, 1)} />);
    const changed = {
      ...generic,
      output: { variety: "Bramley", notes: ["tart"] },
    } as Part;

    cardRenders = 0;
    view.rerender(<ChatMessage message={nextChunk(changed, 2)} />);

    expect(cardRenders).toBe(1);
  });
});
