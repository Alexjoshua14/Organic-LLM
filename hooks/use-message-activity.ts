"use client";

import type { UIMessage } from "ai";

import { useMemo } from "react";

import { messageActivity } from "@/lib/chat/activity-trail";

/** A message's activity disclosures, recomputed only when the message or its live state changes. */
export function useMessageActivity(message: UIMessage, isActivelyStreaming: boolean) {
  return useMemo(
    () => messageActivity(message, isActivelyStreaming),
    [message, isActivelyStreaming]
  );
}
