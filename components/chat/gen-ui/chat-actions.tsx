"use client";

import { createContext, useContext } from "react";

/**
 * What a Gen UI block in a chat thread may do back to that chat. Only hosts that own a
 * conversation provide it (Arcadia's `Chat`); everywhere else (the Gen UI Lab, the welcome
 * page, stage widgets) blocks stay preview-only.
 */
export type GenUIChatActions = {
  /** Send `text` as the user's next message. Rejects while a turn is still running. */
  send: (text: string) => Promise<void>;
};

export const GenUIChatActionsContext = createContext<GenUIChatActions | null>(null);

export const useGenUIChatActions = () => useContext(GenUIChatActionsContext);
