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

const GENERIC_ERROR = "Organic couldn't save that just now. Try again in a moment.";
const REJECTED_CODE = "thread_tuning_rejected";
const TOO_LONG_CODE = "thread_tuning_too_long";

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
      setSubmitting(true);
      setError(null);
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
          } else {
            setThreadTuning(threadId, { persona: { token: body.token, view: body.persona } });
          }

          return { ok: true };
        }

        const code = body && "code" in body ? body.code : undefined;
        const rejected = code === REJECTED_CODE;
        const message =
          ((rejected || code === TOO_LONG_CODE) && body && "error" in body && body.error) ||
          GENERIC_ERROR;

        setError(message);

        return { ok: false, rejected, message };
      } catch {
        setError(GENERIC_ERROR);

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
    submitting,
    error,
    open,
    close,
    submit,
    clear,
    clearError: () => setError(null),
  };
}
