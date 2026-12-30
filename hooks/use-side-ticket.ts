"use client";

import type { UIMessage } from "ai";

import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";

import { latestOpenedTicket, type SideTicket } from "@/lib/chat/btw-tickets";

/**
 * Narrowest chat that can give up the panel's 24rem and keep 32rem for the conversation. Measured
 * on the chat, not the window: the sidebar and the multiagent board narrow it on wide screens.
 */
const BESIDE_MIN_CHAT_PX = 896;

type UseSideTicketParams = {
  /** The side thread. Its ticket stays open after the side thread closes. */
  messages: readonly UIMessage[];
  threadId: string;
  chatRootRef: RefObject<HTMLElement | null>;
};

/**
 * The Ergon ticket a `/btw` side thread opened. Each lookup opens its ticket once, so a closed
 * ticket stays closed; moving to another thread drops it.
 */
export function useSideTicket({ messages, threadId, chatRootRef }: UseSideTicketParams) {
  const [shown, setShown] = useState<{ threadId: string; ticket: SideTicket } | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [beside, setBeside] = useState(false);
  const openedCall = useRef<string | null>(null);
  const latest = useMemo(() => latestOpenedTicket(messages), [messages]);

  if (shown && shown.threadId !== threadId) {
    setShown(null);
    setIsOpen(false);
  }

  const measure = useCallback(
    () => setBeside((chatRootRef.current?.offsetWidth ?? 0) >= BESIDE_MIN_CHAT_PX),
    [chatRootRef]
  );

  const open = useCallback(
    (ticket: SideTicket) => {
      // Measured with the open, so a wide screen never mounts the phone's modal drawer first.
      measure();
      setShown({ threadId, ticket });
      setIsOpen(true);
    },
    [measure, threadId]
  );

  const close = useCallback(() => setIsOpen(false), []);

  useEffect(() => {
    if (!latest || openedCall.current === latest.callId) return;
    openedCall.current = latest.callId;
    open(latest.ticket);
  }, [latest, open]);

  useEffect(() => {
    const chat = chatRootRef.current;

    if (!isOpen || !chat || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);

    observer.observe(chat);

    return () => observer.disconnect();
  }, [isOpen, measure, chatRootRef]);

  /** Kept after closing, so the panel still has its contents while it leaves. */
  return { ticket: shown?.ticket ?? null, isOpen, beside, open, close };
}
