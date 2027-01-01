"use client";

import type { UIMessage } from "ai";

import { createContext, useContext } from "react";

export type MessageDissectionControls = {
  open: (messageId: string) => void;
  /** Warm the card's code and title on hover/focus, so it opens at once with the real title. */
  prefetch: (message: Pick<UIMessage, "id" | "parts">) => void;
};

const MessageDissectionContext = createContext<MessageDissectionControls | null>(null);

export const MessageDissectionProvider = MessageDissectionContext.Provider;

/** Null outside a chat that offers dissection: the action hides. */
export function useMessageDissection(): MessageDissectionControls | null {
  return useContext(MessageDissectionContext);
}
