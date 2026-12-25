"use client";

import type { ThreadTuningResponse } from "@/lib/thread-tuning/intake";
import type { ThreadTuningKind } from "@/lib/thread-tuning/types";

import { useCallback, useEffect, useRef, useState } from "react";

import {
  getThreadTuning,
  setThreadTuning,
  useStoredThreadTuning,
} from "@/lib/thread-tuning/client-store";

export type ThreadTuningSubmitResult =
  | { ok: true }
  | { ok: false; rejected: boolean; message: string };

/**
 * The latest thing sent from the panel and what became of it, per mode. Kept for the session
 * (not cleared by closing the panel), so the owner can always see whether it landed.
 */
export type ThreadTuningExchange = {
  text: string;
  status: "pending" | "done" | "rejected" | "error";
  /** Result line on success, the server's message on failure. */
  message?: string;
};

const GENERIC_ERROR = "Organic couldn't save that just now. Try again in a moment.";
const REJECTED_CODE = "thread_tuning_rejected";

/**
 * One thread-tuning panel per thread: which mode is open, its starters, and the submit path.
 * Tuning itself is stored per thread (client-store); this hook only drives the panel.
 */
export function useThreadTuningSession({
  threadId,
  enabled,
}: {
  threadId: string | undefined;
  enabled: boolean;
}) {
  const [mode, setMode] = useState<ThreadTuningKind | null>(null);
  const [sessionKey, setSessionKey] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [starters, setStarters] = useState<Partial<Record<ThreadTuningKind, string[]>>>({});
  const [exchanges, setExchanges] = useState<
    Partial<Record<ThreadTuningKind, ThreadTuningExchange>>
  >({});
  const tuning = useStoredThreadTuning(threadId);
  const startersRequested = useRef(new Set<string>());
  const seq = useRef(0);
  const isOpen = enabled && mode !== null && Boolean(threadId);

  const loadStarters = useCallback(
    (kind: ThreadTuningKind) => {
      if (!threadId) return;
      const key = `${threadId}:${kind}`;

      if (startersRequested.current.has(key)) return;
      startersRequested.current.add(key);
      void fetch(`/api/chat/${threadId}/tuning/starters`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind }),
      })
        .then(async (res) => (res.ok ? ((await res.json()) as { starters: string[] }) : null))
        .then((body) => setStarters((current) => ({ ...current, [kind]: body?.starters ?? [] })))
        .catch(() => setStarters((current) => ({ ...current, [kind]: [] })));
    },
    [threadId]
  );

  const open = useCallback(
    (kind: ThreadTuningKind) => {
      if (!enabled || !threadId) return;
      setMode(kind);
      setError(null);
      setSessionKey((current) => {
        if (current) return current;
        seq.current += 1;

        return `tuning:${threadId}:${seq.current}`;
      });
      loadStarters(kind);
    },
    [enabled, threadId, loadStarters]
  );

  const close = useCallback(() => {
    setMode(null);
    setSessionKey(null);
    setError(null);
  }, []);

  // Starters are per thread; a new thread starts closed with none fetched.
  useEffect(() => {
    close();
    setStarters({});
    setExchanges({});
    startersRequested.current.clear();
  }, [threadId, close]);

  useEffect(() => {
    if (!enabled) close();
  }, [enabled, close]);

  const submit = useCallback(
    async (rawText: string, kindOverride?: ThreadTuningKind): Promise<ThreadTuningSubmitResult> => {
      const kind = kindOverride ?? mode;
      const text = rawText.trim();

      if (!threadId || !kind || !text) return { ok: false, rejected: false, message: "" };
      const record = (exchange: ThreadTuningExchange) =>
        setExchanges((current) => ({ ...current, [kind]: exchange }));

      setSubmitting(true);
      setError(null);
      record({ text, status: "pending" });
      try {
        const personaToken =
          kind === "persona" ? getThreadTuning(threadId)?.persona?.token : undefined;
        const res = await fetch(`/api/chat/${threadId}/tuning`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ kind, text, ...(personaToken ? { personaToken } : {}) }),
        });
        const body = (await res.json().catch(() => null)) as
          | ThreadTuningResponse
          | { error?: string; code?: string }
          | null;

        if (res.ok && body && "token" in body) {
          if (body.kind === "intent") {
            setThreadTuning(threadId, { intent: { token: body.token, view: body.intent } });
            record({
              text,
              status: "done",
              message: `Pinned ${body.intent.modelName} for “${body.intent.label}”.`,
            });
          } else {
            setThreadTuning(threadId, { persona: { token: body.token, view: body.persona } });
            record({
              text,
              status: "done",
              message: `Persona updated: ${body.persona.lastChange}`,
            });
          }

          return { ok: true };
        }

        const code = body && "code" in body ? body.code : undefined;
        const rejected = code === REJECTED_CODE;
        // Show what the server said; a bare status is still better than a vague apology.
        const message =
          (body && "error" in body && body.error) || `${GENERIC_ERROR} (HTTP ${res.status})`;

        setError(message);
        record({ text, status: rejected ? "rejected" : "error", message });

        return { ok: false, rejected, message };
      } catch {
        setError(GENERIC_ERROR);
        record({ text, status: "error", message: GENERIC_ERROR });

        return { ok: false, rejected: false, message: GENERIC_ERROR };
      } finally {
        setSubmitting(false);
      }
    },
    [mode, threadId]
  );

  const clear = useCallback(
    (kind: ThreadTuningKind) => {
      if (threadId) setThreadTuning(threadId, { [kind]: null });
    },
    [threadId]
  );

  return {
    isOpen,
    mode,
    setMode: (kind: ThreadTuningKind) => {
      setMode(kind);
      loadStarters(kind);
    },
    sessionKey: isOpen ? sessionKey : null,
    tuning: enabled ? tuning : null,
    starters: mode ? (starters[mode] ?? null) : null,
    exchange: mode ? (exchanges[mode] ?? null) : null,
    submitting,
    error,
    open,
    close,
    submit,
    clear,
    clearError: () => setError(null),
  };
}
