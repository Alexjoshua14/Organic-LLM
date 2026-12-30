"use client";

import type { UIMessage } from "ai";
import type { ChatSnapshot, ThreadMessagePage } from "@/lib/chat/thread-message-page";

import { useCallback, useMemo, useState } from "react";

import { mergeMessagePage } from "@/lib/chat/thread-message-page";

/**
 * The SDK owns the live tail. Prepending older pages must never replace a streaming reply
 * or change what gets sent. Seed both boundaries once per thread, just like useChat does
 * for the initial messages, even if a route refresh supplies a newer snapshot.
 */
export function useThreadHistory(
  threadId: string,
  snapshot: ChatSnapshot | null,
  tail: UIMessage[]
) {
  const initial = () => ({
    threadId,
    cursor: snapshot?.olderCursor,
    newerCursor: snapshot?.newerCursor,
    earlier: [] as UIMessage[],
  });
  const [history, setHistory] = useState(initial);
  const active = history.threadId === threadId ? history : initial();

  if (active !== history) setHistory(active);

  const prepend = useCallback(
    (before: string, page: ThreadMessagePage) => {
      setHistory((current) => {
        if (current.threadId !== threadId || current.cursor !== before) return current;

        return {
          ...current,
          earlier: mergeMessagePage(current.earlier, page.messages, "before"),
          cursor: page.olderCursor,
        };
      });
    },
    [threadId]
  );
  const transcript = useMemo(
    () => (active.earlier.length ? mergeMessagePage(tail, active.earlier, "before") : tail),
    [active.earlier, tail]
  );

  return { transcript, cursor: active.cursor, newerCursor: active.newerCursor, prepend };
}
