"use client";

import type { ThreadMessagePage } from "@/lib/chat/thread-message-page";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useStickToBottomContext } from "use-stick-to-bottom";

import { measureEarlierMessages } from "@/lib/perf/history";
import { Button } from "@/components/third-party/ui/button";

export type EarlierMessagesProps = {
  threadId: string;
  cursor: string | null;
  prepend: (before: string, page: ThreadMessagePage) => void;
};

// Start the request half a screen before the top, only when moving toward older messages.
const PREFETCH_VIEWPORT_FRACTION = 0.5;

function capturePosition(marker: HTMLElement, scroller: HTMLElement) {
  const top = scroller.getBoundingClientRect().top;
  let row = marker.nextElementSibling;

  while (row?.nextElementSibling && row.getBoundingClientRect().bottom <= top) {
    row = row.nextElementSibling;
  }
  const position = () =>
    row?.isConnected
      ? row.getBoundingClientRect().top - scroller.getBoundingClientRect().top
      : null;
  const previous = position();
  const height = scroller.scrollHeight;
  const offset = scroller.scrollTop;

  return () => {
    // A message can disappear when its choice receipt is reunited with the question.
    const current = position();

    if (previous != null && current != null) {
      scroller.scrollTop += current - previous;
    } else {
      scroller.scrollTop = offset + scroller.scrollHeight - height;
    }
  };
}

/** Automatic on upward scroll, with a keyboard and retry path even on a short first page. */
export function EarlierMessages({ threadId, cursor, prepend }: EarlierMessagesProps) {
  const { scrollRef, stopScroll, state: follower } = useStickToBottomContext();
  const marker = useRef<HTMLDivElement>(null);
  const pending = useRef<AbortController | null>(null);
  const afterPrepend = useRef<(() => void) | null>(null);
  const restore = useRef<(() => void) | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");

  useLayoutEffect(() => {
    restore.current?.();
    restore.current = null;
    pending.current = null;
    setState("idle");

    return () => {
      // Changing the cursor commits the prepend. A still-pending fetch is a
      // cancellation instead, including when the reader leaves the thread.
      if (afterPrepend.current) afterPrepend.current();
      else pending.current?.abort();
      afterPrepend.current = null;
    };
  }, [cursor, threadId]);

  const load = useCallback(async () => {
    if (!cursor || pending.current) return;
    const controller = new AbortController();

    const measure = measureEarlierMessages(scrollRef.current, controller.signal);

    pending.current = controller;
    setState("loading");
    try {
      const response = await fetch(
        `/api/chat/${encodeURIComponent(threadId)}/arcadia/messages?before=${encodeURIComponent(cursor)}`,
        { cache: "no-store", signal: controller.signal }
      );

      if (!response.ok) throw new Error("History unavailable");
      const page = (await response.json()) as ThreadMessagePage;

      if (controller.signal.aborted) return;
      if (
        !Array.isArray(page.messages) ||
        page.olderCursor === cursor ||
        (page.olderCursor !== null && (typeof page.olderCursor !== "string" || !page.olderCursor))
      ) {
        throw new Error("Invalid history page");
      }

      if (measure) {
        const received = performance.now();

        afterPrepend.current = () =>
          requestAnimationFrame(() => requestAnimationFrame(() => measure(received)));
      }

      // Snapshot at commit time, not request time. The reader may have kept scrolling, or
      // jumped back to the live answer while the request was in flight.
      const scroller = scrollRef.current;

      if (
        scroller &&
        marker.current &&
        (scroller.scrollTop <= 0 ||
          scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1)
      ) {
        stopScroll();
        restore.current = capturePosition(marker.current, scroller);
      }
      prepend(cursor, page);
    } catch {
      if (controller.signal.aborted) return;
      measure?.(null);
      afterPrepend.current = null;
      pending.current = null;
      setState("failed");
    }
  }, [cursor, prepend, scrollRef, stopScroll, threadId]);

  useEffect(() => {
    const scroller = scrollRef.current;

    if (!scroller || !cursor || state !== "idle") return;
    // Reuse the position just written on open instead of forcing another layout.
    let last = follower.ignoreScrollToTop ?? scroller.scrollTop;
    const onScroll = () => {
      const top = scroller.scrollTop;

      if (top < last && top <= scroller.clientHeight * PREFETCH_VIEWPORT_FRACTION) void load();
      last = top;
    };

    // A short first page cannot emit an upward scroll event. Wait for an explicit upward
    // gesture there too, so a tall viewport never cascades through history on mount.
    let startY: number | undefined;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && event.deltaY < 0 && scroller.scrollTop <= 0) void load();
    };
    const onTouchStart = (event: TouchEvent) => {
      startY = event.touches.length === 1 ? event.touches[0]?.clientY : undefined;
    };
    const onTouchMove = (event: TouchEvent) => {
      if (startY == null || event.touches.length !== 1) return;
      if (event.touches[0]!.clientY > startY && scroller.scrollTop <= 0) void load();
      startY = undefined;
    };

    scroller.addEventListener("scroll", onScroll, { passive: true });
    scroller.addEventListener("wheel", onWheel, { passive: true });
    scroller.addEventListener("touchstart", onTouchStart, { passive: true });
    scroller.addEventListener("touchmove", onTouchMove, { passive: true });

    return () => {
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("wheel", onWheel);
      scroller.removeEventListener("touchstart", onTouchStart);
      scroller.removeEventListener("touchmove", onTouchMove);
    };
  }, [cursor, follower, load, scrollRef, state]);

  if (!cursor) return null;

  return (
    <div ref={marker} className="flex justify-center" aria-live="polite">
      <Button
        aria-disabled={state === "loading"}
        className="organic-focus text-muted-foreground"
        size="sm"
        type="button"
        variant="ghost"
        onClick={() => void load()}
      >
        {state === "loading"
          ? "Loading earlier messages…"
          : state === "failed"
            ? "Couldn't load earlier messages. Retry"
            : "Load earlier messages"}
      </Button>
    </div>
  );
}
