"use client";

import type { UIMessage } from "ai";

import { createContext, useContext } from "react";

export type MessageDissectionControls = {
  /** The reply being dissected, or null. */
  activeMessageId: string | null;
  open: (messageId: string) => void;
  /** Warm the title cache on hover/focus, so the card opens with the real title. */
  prefetch: (message: Pick<UIMessage, "id" | "parts">) => void;
};

const MessageDissectionContext = createContext<MessageDissectionControls | null>(null);

export const MessageDissectionProvider = MessageDissectionContext.Provider;

/** Null outside a chat that offers dissection: the action hides. */
export function useMessageDissection(): MessageDissectionControls | null {
  return useContext(MessageDissectionContext);
}
