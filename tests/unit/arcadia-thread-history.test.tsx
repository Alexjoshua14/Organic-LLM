import type { UIMessage } from "ai";
import type { ChatSnapshot, ThreadMessagePage } from "@/lib/chat/thread-message-page";

import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

import { ensureDom } from "../helpers/render";

import { useBackgroundThreadMessages } from "@/hooks/use-background-thread-messages";
import { useThreadHistory } from "@/hooks/use-thread-history";

ensureDom();

const message = (id: string): UIMessage => ({
  id,
  role: "assistant",
  parts: [{ type: "text", text: id }],
});
const page = (id: string): ThreadMessagePage => ({
  messages: [message(id)],
  olderCursor: `older-${id}`,
  newerCursor: `newer-${id}`,
});
const snapshot = (id: string): ChatSnapshot => ({
  thread: { id, created_at: "", updated_at: "" },
  ...page(id),
});
const originalVisibility = Object.getOwnPropertyDescriptor(document, "visibilityState");

afterEach(() => {
  cleanup();
  if (originalVisibility) Object.defineProperty(document, "visibilityState", originalVisibility);
  else Reflect.deleteProperty(document, "visibilityState");
});

describe("Arcadia thread history", () => {
  test("a page arriving during a stream keeps the live message and ignores repeated responses", () => {
    const first = snapshot("A");
    const { result, rerender } = renderHook(
      (tail: UIMessage[]) => useThreadHistory("A", first, tail),
      { initialProps: first.messages }
    );
    const prepend = result.current.prepend;
    const live = [...first.messages, message("stream")];

    rerender(live);
    act(() => prepend("older-A", page("prior")));
    act(() => prepend("older-A", page("duplicate")));
    expect(result.current.transcript.map((m) => m.id)).toEqual(["prior", "A", "stream"]);
    expect(result.current.transcript.at(-1)).toBe(live[1]);
    expect(result.current.cursor).toBe("older-prior");
    expect(result.current.newerCursor).toBe("newer-A");
    expect(live).toHaveLength(2);
  });

  test("a refresh keeps both initial cursors, a thread change resets them and rejects stale pages", () => {
    const first = snapshot("A");
    const { result, rerender } = renderHook(
      (data: ChatSnapshot) => useThreadHistory(data.thread.id, data, data.messages),
      { initialProps: first }
    );
    const prependA = result.current.prepend;

    act(() => prependA("older-A", page("prior")));
    rerender({ ...first, olderCursor: "changed", newerCursor: "would-skip-replies" });
    expect(result.current.newerCursor).toBe("newer-A");
    expect(result.current.cursor).toBe("older-prior");

    const next = { ...snapshot("B"), olderCursor: "older-prior" };

    rerender(next);
    act(() => prependA("older-prior", page("late")));
    expect(result.current.transcript).toBe(next.messages);
    expect(result.current.newerCursor).toBe("newer-B");
    expect(result.current.cursor).toBe("older-prior");
  });

  test("polls only after the last confirmed row and never appends a legacy window or a stale response", async () => {
    Object.defineProperty(document, "visibilityState", { configurable: true, value: "visible" });
    const calls: string[] = [];
    let release!: (value: Response) => void;
    const pending = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const fetchSpy = spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      calls.push(String(url));
      if (calls.length === 1) return Response.json({ messages: [message("old-window")] });
      if (calls.length === 2) return Response.json(page("2"));
      if (calls.length === 3) return pending;

      return Response.json(page("B-reply"));
    });
    let messages = [message("1")];
    const setMessages = (update: (current: UIMessage[]) => UIMessage[]) => {
      messages = update(messages);
    };

    try {
      const first = {
        enabled: true,
        threadId: "A",
        newerCursor: "newer-1",
        status: "ready",
        setMessages,
      };
      const { rerender } = renderHook(useBackgroundThreadMessages, { initialProps: first });

      await act(async () => {});
      expect(messages.map((m) => m.id)).toEqual(["1"]);
      rerender({ ...first, enabled: false });
      rerender(first);
      await waitFor(() => expect(messages.map((m) => m.id)).toEqual(["1", "2"]));
      rerender({ ...first, enabled: false });
      rerender(first);
      messages = [message("B")];
      rerender({ ...first, threadId: "B", newerCursor: "newer-B" });
      await act(async () => release(Response.json(page("A-late"))));

      expect(messages.map((m) => m.id)).toEqual(["B", "B-reply"]);
      expect(calls).toEqual([
        "/api/chat/A/arcadia/messages?after=newer-1",
        "/api/chat/A/arcadia/messages?after=newer-1",
        "/api/chat/A/arcadia/messages?after=newer-2",
        "/api/chat/B/arcadia/messages?after=newer-B",
      ]);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
