"use client";

import type { UIMessage } from "ai";

import { useEffect, useRef } from "react";

import { mergeMessagePage, type ThreadMessagePage } from "@/lib/chat/thread-message-page";

const BACKGROUND_MESSAGES_POLL_MS = 4_000;

/** Merge persisted replies without replacing a local user turn or a live stream. */
export function useBackgroundThreadMessages(args: {
  threadId: string;
  enabled: boolean;
  newerCursor?: string;
  status: string;
  setMessages: (updater: (messages: UIMessage[]) => UIMessage[]) => void;
}) {
  const current = useRef(args);
  const position = useRef({ threadId: args.threadId, after: args.newerCursor });

  current.current = args;

  useEffect(() => {
    if (position.current.threadId !== args.threadId) {
      position.current = { threadId: args.threadId, after: args.newerCursor };
    }
    if (!args.enabled) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const poll = async () => {
      try {
        if (document.visibilityState !== "visible" || current.current.status !== "ready") return;
        const { after } = position.current;
        const path = `/api/chat/${encodeURIComponent(args.threadId)}/arcadia/messages`;
        const response = await fetch(after ? `${path}?after=${encodeURIComponent(after)}` : path, {
          cache: "no-store",
          signal: controller.signal,
        });

        if (!response.ok || cancelled) return;
        const payload = (await response.json()) as ThreadMessagePage;

        if (
          cancelled ||
          current.current.threadId !== args.threadId ||
          current.current.status !== "ready"
        )
          return;
        // An older server may return its entire recent window without a cursor. Appending it
        // here would put unloaded history below the latest reply.
        if (!Array.isArray(payload.messages) || (after && !payload.newerCursor)) return;
        if (payload.newerCursor) position.current.after = payload.newerCursor;
        if (!payload.messages.length) return;
        current.current.setMessages((messages) =>
          mergeMessagePage(messages, payload.messages, "after")
        );
      } catch {
        // Keep the displayed conversation during an offline interval.
      } finally {
        if (!cancelled) timer = setTimeout(poll, BACKGROUND_MESSAGES_POLL_MS);
      }
    };

    void poll();

    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timer);
    };
  }, [args.enabled, args.threadId, args.newerCursor]);
}
