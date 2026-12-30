import type { ReactNode } from "react";

import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { cleanup, fireEvent } from "@testing-library/react";

import { render } from "../helpers/render";
import { waitForElement, waitUntil } from "../helpers/wait";
import { installBrowserMedia } from "../helpers/browser-media";
import { composerField, setComposerText } from "../helpers/composer";

const clerk = { ...(await import("@clerk/nextjs")) };
const chat = { ...(await import("@/lib/context/chat-context")) };
const nav = { ...(await import("next/navigation")) };
let userId: string | null = "fictional-owner";

mock.module("@clerk/nextjs", () => ({
  ...clerk,
  useUser: () => ({ user: null }),
  useAuth: () => ({ isLoaded: true, userId, sessionId: userId }),
}));
mock.module("@/lib/context/chat-context", () => ({
  ...chat,
  useSharedChatContext: () => ({ refreshSidebarChats: () => undefined }),
}));
mock.module("next/navigation", () => ({
  ...nav,
  useSearchParams: () => new URLSearchParams({ initialMessage: "Fictional draft" }),
}));
const shell = ({ children }: { children: ReactNode }) => <div>{children}</div>;
mock.module("@/components/layout/page", () => ({ default: shell }));
mock.module("@/components/third-party/ai-elements/conversation", () => ({
  Conversation: shell,
  ConversationScrollButton: () => null,
}));
mock.module("@/components/chat/chat-thread", () => ({
  ChatThread: ({ messages }: { messages: unknown[] }) => (
    <output>{JSON.stringify(messages)}</output>
  ),
}));

const { default: RemyTemporaryPage } = await import("@/app/remy/tmp/page");

const oldCache = JSON.stringify({
  id: "legacy",
  messages: [{ id: "old", role: "user", parts: [{ type: "text", text: "Synthetic old account" }] }],
  saved: true,
  updatedAt: "2020-01-01T00:00:00Z",
});
const requests: Array<{ id: string; messages: unknown[] }> = [];
const urls: string[] = [];
let restore: () => void;

beforeEach(() => {
  const restoreMedia = installBrowserMedia();
  // JSDOM has no selection geometry. ProseMirror reads it when a URL prefills the draft.
  const range = window.Range.prototype;
  Object.defineProperties(range, {
    getClientRects: { configurable: true, value: () => [] },
    getBoundingClientRect: { configurable: true, value: () => new window.DOMRect() },
  });
  const fetchMock = spyOn(globalThis, "fetch").mockImplementation(async (url, options) => {
    urls.push(String(url));
    if (String(url) !== "/api/ai/remy") return new Response(null, { status: 404 });
    requests.push(JSON.parse(String(options?.body)));
    const events = [
      { type: "start", messageId: `answer-${requests.length}` },
      { type: "text-start", id: "response" },
      { type: "text-delta", id: "response", delta: "Roast the plums" },
      { type: "text-end", id: "response" },
      { type: "finish", finishReason: "stop" },
    ];

    return new Response(
      events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n\n",
      {
        headers: { "content-type": "text/event-stream", "x-vercel-ai-ui-message-stream": "v1" },
      }
    );
  });
  requests.length = urls.length = 0;
  userId = "fictional-owner";
  localStorage.setItem("remy-tmp-chat", oldCache);
  restore = () => {
    fetchMock.mockRestore();
    restoreMedia();
    Reflect.deleteProperty(range, "getClientRects");
    Reflect.deleteProperty(range, "getBoundingClientRect");
    localStorage.removeItem("remy-tmp-chat");
  };
});

afterEach(() => {
  cleanup();
  restore();
});

const SLOW_UI_TEST_MS = 30_000;

test(
  "the real temporary composer sends twice without auto-submitting, preflighting or sharing a browser transcript",
  async () => {
    const view = render(<RemyTemporaryPage />);

    await waitUntil(() => composerField(view.container).value === "Fictional draft");
    expect(requests).toHaveLength(0);
    expect(view.container.textContent).not.toContain("Synthetic old account");
    setComposerText(view.container, "Plum recipe for test@example.test");
    fireEvent.click(await waitForElement(() => view.queryByRole("button", { name: "Submit" })));
    await waitUntil(() => Boolean(view.container.textContent?.includes("Roast the plums")));
    setComposerText(view.container, "Add cinnamon");
    fireEvent.click(await waitForElement(() => view.queryByRole("button", { name: "Submit" })));
    await waitUntil(() => requests.length === 2);
    expect(requests[0].id).toBe(requests[1].id);
    expect(requests[1].messages).toHaveLength(3);
    expect(JSON.stringify(requests)).not.toContain("test@example.test");
    expect(JSON.stringify(requests)).not.toContain("Synthetic old account");
    for (const request of requests) {
      expect(request).toMatchObject({ isTmpChat: true, persistToSupabase: false, memory: false });
    }
    expect(urls).not.toContain("/api/chat/auto-model");
    expect(urls).not.toContain("/api/chat/context-budget");
    expect(localStorage.getItem("remy-tmp-chat")).toBe(oldCache);

    userId = "another-fictional-owner";
    view.rerender(<RemyTemporaryPage />);
    expect(view.container.textContent).not.toContain("Roast the plums");
    expect(view.container.textContent).not.toContain("Add cinnamon");
    expect(requests).toHaveLength(2);
  },
  SLOW_UI_TEST_MS
);
