"use client";

import type { RabbitHoleSession } from "@/lib/schemas/rabbitHoleSchemas";

import { useEffect, useRef } from "react";

import { getSessionById } from "@/data/supabase/rabbitholes";
import { nudgeSidebarActivity } from "@/hooks/use-sidebar-activity";
import { rabbitHoleGenerationHasStalled } from "@/lib/rabbit-holes/generation-step";

const POLL_INTERVAL_MS = 2500;

/** Set NEXT_PUBLIC_DEBUG=1 or true in .env.local (dev only) to log each poll to the console. */
const POLL_DEBUG = typeof process !== "undefined" && process.env.NODE_ENV === "development";

/**
 * Polls for session completion when a node is generating. When the server clears
 * generating_node_id, the article arrives, or the generation stalls, reports the session.
 * Cleanup on unmount. Swap-ready for Realtime later.
 */
export function useGenerationCompletion(
  sessionId: string | null,
  generatingNodeId: string | null,
  onSessionUpdated: (session: RabbitHoleSession) => void
): void {
  const onSessionUpdatedRef = useRef(onSessionUpdated);

  onSessionUpdatedRef.current = onSessionUpdated;

  useEffect(() => {
    if (!sessionId || !generatingNodeId) return;

    // The sidebar shows this node as working; tell it now rather than on the next navigation.
    nudgeSidebarActivity();

    let cancelled = false;
    const intervalId = setInterval(async () => {
      if (cancelled) return;
      if (POLL_DEBUG) {
        console.log("[useGenerationCompletion] poll", generatingNodeId, new Date().toISOString());
      }
      const res = await getSessionById(sessionId);

      if (cancelled) return;
      if (res.error || !res.data) return;
      const session = res.data;
      const done =
        session.generatingNodeId === null ||
        session.generatingNodeId === undefined ||
        Boolean(session.nodesById[generatingNodeId]?.articleHtml?.trim()) ||
        rabbitHoleGenerationHasStalled(session.updatedAt ?? session.createdAt, Date.now());

      if (done) {
        cancelled = true;
        clearInterval(intervalId);
        nudgeSidebarActivity();
        onSessionUpdatedRef.current(session);
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      clearInterval(intervalId);
    };
  }, [sessionId, generatingNodeId]);
}
