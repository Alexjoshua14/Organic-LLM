"use client";

import { useCallback, useRef, useState } from "react";

import { boundArcadiaCompactGuidance } from "@/lib/chat/arcadia-manual-compaction";

/** One `/compact` run, shown in the thread where it was asked for. Not saved. */
export type ThreadCompactionNotice = {
  /** `note` covers "nothing to do" and failures. */
  state: "running" | "compacted" | "note";
  text: string;
  /** The last message when the command ran; the notice sits under it. */
  afterMessageId: string;
};

type CompactPayload = {
  status?: string;
  reason?: string;
  error?: string;
  condensedMessageCount?: number;
  previewUpdated?: boolean;
} | null;

type CompactOutcome = Pick<ThreadCompactionNotice, "state" | "text">;

const FAILED: CompactOutcome = { state: "note", text: "Couldn’t compact this thread" };

export function compactOutcome(status: number, payload: CompactPayload): CompactOutcome {
  if (status === 409 || payload?.status === "busy") {
    return { state: "note", text: "This thread is already being compacted" };
  }
  if (status < 200 || status >= 300) {
    return payload?.error ? { state: "note", text: payload.error } : FAILED;
  }
  if (payload?.status === "noop") {
    return {
      state: "note",
      text:
        payload.reason === "already_up_to_date"
          ? "Already compact — summary is up to date"
          : "Nothing to compact yet",
    };
  }
  if (payload?.status !== "compacted") {
    return { state: "note", text: "Couldn’t confirm compaction" };
  }
  if (payload.previewUpdated === false) {
    return {
      state: "compacted",
      text: "Context compacted. The thread preview couldn’t be updated.",
    };
  }
  const count = payload.condensedMessageCount ?? 0;

  return {
    state: "compacted",
    text:
      count > 0 ? `Compacted ${count} older turn${count === 1 ? "" : "s"}` : "Context compacted",
  };
}

/**
 * Runs `/compact` and keeps its progress per thread, so switching threads mid-run neither moves
 * the notice nor loses its result.
 */
export function useArcadiaCompact(
  threadId: string | null | undefined,
  /** The server confirmed the thread's compact boundary; called with that thread's id. */
  onConfirmed: (threadId: string) => void
) {
  const [notices, setNotices] = useState<Readonly<Record<string, ThreadCompactionNotice>>>({});
  const running = useRef(new Set<string>());

  const compact = useCallback(
    async (guidance: string, afterMessageId: string) => {
      if (!threadId || running.current.has(threadId)) return;
      const show = (outcome: CompactOutcome) =>
        setNotices((current) => ({ ...current, [threadId]: { ...outcome, afterMessageId } }));

      running.current.add(threadId);
      show({ state: "running", text: "Compacting context" });

      try {
        const bounded = boundArcadiaCompactGuidance(guidance);
        const response = await fetch(`/api/chat/${encodeURIComponent(threadId)}/arcadia/compact`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(bounded ? { guidance: bounded } : {}),
        });
        const payload = (await response.json().catch(() => null)) as CompactPayload;

        // Refresh the server-stamped boundary before another turn is sent.
        if (response.ok && (payload?.status === "compacted" || payload?.status === "noop")) {
          onConfirmed(threadId);
        }
        show(compactOutcome(response.status, payload));
      } catch {
        show(FAILED);
      } finally {
        running.current.delete(threadId);
      }
    },
    [threadId, onConfirmed]
  );

  return { compact, notice: threadId ? notices[threadId] : undefined };
}
