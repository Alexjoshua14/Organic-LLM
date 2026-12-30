"use client";

import type { JevTypingResponse } from "@/lib/experiments/jev-typing/handler";

import { useCallback, useEffect, useRef, useState } from "react";

import { normalizeDraft } from "@/lib/experiments/jev-typing/scheduler";

const ENDPOINT = "/api/sandbox/experiments/jev-typing";

/** Ask only once the draft has settled: this call runs only when compaction is on the table. */
export const HISTORY_CHECK_PAUSE_MS = 800;

export type HistoryCheck = {
  /** Jev's p(the draft needs earlier details word for word) for the current draft, if asked. */
  probability: number | null;
  calls: number;
  costUsd: number;
  /** Forget calls, cost and cached answers, and drop any request still on its way. */
  reset: () => void;
};

const EMPTY_STATE = { probability: null, calls: 0, costUsd: 0 } as const;

/**
 * One extra Jev question, asked only while compaction is a candidate: does this draft depend on
 * exact earlier details? Answers are cached per draft, so returning to a draft is free.
 */
export function useHistoryCheck(text: string, active: boolean): HistoryCheck {
  const cache = useRef(new Map<string, number>());
  const [state, setState] = useState<Omit<HistoryCheck, "reset">>(EMPTY_STATE);
  // Bumped on reset so the effect re-runs: its cleanup aborts a request from before the reset.
  const [generation, setGeneration] = useState(0);
  const key = normalizeDraft(text);
  const cached = cache.current.get(key);
  const reset = useCallback(() => {
    cache.current.clear();
    setState(EMPTY_STATE);
    setGeneration((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!active || !key || cache.current.has(key)) return;

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      const response = await fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: key, preset: "route-history" }),
        signal: controller.signal,
      }).catch(() => null);
      const body = (await response?.json().catch(() => null)) as JevTypingResponse | null;

      if (controller.signal.aborted || !body?.ok) return;
      const history = body.answers.find((answer) => answer.id === "history");
      const probability =
        history?.options.find((option) => option.key === "true")?.probability ?? 0;

      cache.current.set(key, probability);
      setState((prev) => ({
        probability,
        calls: prev.calls + 1,
        costUsd: prev.costUsd + (body.costUsd ?? 0),
      }));
    }, HISTORY_CHECK_PAUSE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [active, key, generation]);

  return { ...state, probability: active ? (cached ?? null) : null, reset };
}
