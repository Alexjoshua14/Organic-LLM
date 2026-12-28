import type { UIMessage } from "ai";

import { afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";

import { render } from "../helpers/render";

import { ChatThread } from "@/components/chat/chat-thread";
import { Conversation } from "@/components/third-party/ai-elements/conversation";
import {
  compactOutcome,
  type ThreadCompactionNotice,
  useArcadiaCompact,
} from "@/hooks/use-arcadia-compact";

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as typeof ResizeObserver;
});

afterEach(() => cleanup());

const messages: UIMessage[] = ["one", "two", "three"].map((text, i) => ({
  id: `u${i + 1}`,
  role: "user",
  parts: [{ type: "text", text }],
}));

function thread(notice: ThreadCompactionNotice, shown = messages) {
  return render(
    <Conversation>
      <ChatThread compactionNotice={notice} messages={shown} status="ready" />
    </Conversation>
  ).container;
}

describe("/compact in the thread", () => {
  test("sits under the message it was asked after, not at the end", () => {
    const row = thread({ state: "compacted", text: "Context compacted", afterMessageId: "u2" });
    const text = row.textContent ?? "";

    expect(row.querySelector("[data-compaction='compacted']")).not.toBeNull();
    expect(text.indexOf("two")).toBeLessThan(text.indexOf("Context compacted"));
    expect(text.indexOf("Context compacted")).toBeLessThan(text.indexOf("three"));
  });

  test("a nothing-to-do note leaves once the thread moves on; a result stays", () => {
    const note = { text: "Nothing to compact yet", afterMessageId: "u2" } as const;

    expect(
      thread({ state: "note", ...note }, messages.slice(0, 2)).querySelector("[data-compaction]")
    ).not.toBeNull();
    cleanup();
    expect(thread({ state: "note", ...note }).querySelector("[data-compaction]")).toBeNull();
  });

  test("a missing anchor falls back to the end of the thread", () => {
    expect(
      thread({ state: "running", text: "Compacting context", afterMessageId: "gone" }).querySelector(
        "[data-compaction='running']"
      )
    ).not.toBeNull();
  });
});

describe("compactOutcome", () => {
  test("names each result", () => {
    expect(compactOutcome(200, { status: "compacted", condensedMessageCount: 1 })).toEqual({
      state: "compacted",
      text: "Compacted 1 older turn",
    });
    expect(compactOutcome(200, { status: "compacted", condensedMessageCount: 12 }).text).toBe(
      "Compacted 12 older turns"
    );
    expect(compactOutcome(409, null).state).toBe("note");
    expect(compactOutcome(429, { error: "Too many requests" }).text).toBe("Too many requests");
    expect(compactOutcome(500, null).text).toBe("Couldn’t compact this thread");
    expect(compactOutcome(200, null).text).toBe("Couldn’t confirm compaction");
  });
});

describe("useArcadiaCompact", () => {
  test("keeps a run with its own thread and ignores a second run while busy", async () => {
    const pending = Promise.withResolvers<Response>();
    const fetchSpy = spyOn(globalThis, "fetch").mockReturnValue(pending.promise as never);
    const confirmed: string[] = [];
    const onConfirmed = (id: string) => void confirmed.push(id);

    try {
      const hook = renderHook(({ id }) => useArcadiaCompact(id, onConfirmed), {
        initialProps: { id: "a" },
      });
      let run!: Promise<void>;

      act(() => {
        run = hook.result.current.compact("", "u1");
        void hook.result.current.compact("", "u1");
      });
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(hook.result.current.notice?.state).toBe("running");

      hook.rerender({ id: "b" });
      expect(hook.result.current.notice).toBeUndefined();

      pending.resolve(Response.json({ status: "compacted", condensedMessageCount: 3 }));
      await act(() => run);
      expect(hook.result.current.notice).toBeUndefined();
      hook.rerender({ id: "a" });
      expect(hook.result.current.notice?.text).toBe("Compacted 3 older turns");
      expect(confirmed).toEqual(["a"]);
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
