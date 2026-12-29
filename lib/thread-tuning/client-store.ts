"use client";

import type { ThreadIntentView, ThreadPersonaView } from "./types";

import { useEffect, useState } from "react";

/**
 * Per-thread tuning kept in this browser (v1). The server signed each token; this store only
 * holds them and what the panel shows. The proposed server-side column replaces it
 * (organic-llm-hub/decisions/20261201-auto-intent-model-intel-proposed.md).
 */

const STORAGE_KEY = "organic-llm-thread-tuning:v1";
const CHANGE_EVENT = "organic-llm-thread-tuning";
/** Most recently tuned threads kept; older ones fall back to untuned. */
const MAX_THREADS = 60;

export type StoredThreadTuning = {
  intent?: { token: string; view: ThreadIntentView };
  persona?: { token: string; view: ThreadPersonaView };
  updatedAt: number;
};

type TuningMap = Record<string, StoredThreadTuning>;

function readAll(): TuningMap {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};

    return parsed && typeof parsed === "object" ? (parsed as TuningMap) : {};
  } catch {
    return {};
  }
}

function writeAll(map: TuningMap): void {
  try {
    const kept = Object.entries(map)
      .sort(([, a], [, b]) => b.updatedAt - a.updatedAt)
      .slice(0, MAX_THREADS);

    localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // Storage blocked or full: the thread simply stays untuned.
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function getThreadTuning(threadId: string | undefined): StoredThreadTuning | null {
  if (!threadId || typeof window === "undefined") return null;

  return readAll()[threadId] ?? null;
}

export function setThreadTuning(
  threadId: string,
  patch: {
    intent?: StoredThreadTuning["intent"] | null;
    persona?: StoredThreadTuning["persona"] | null;
  }
): void {
  const all = readAll();
  const next: StoredThreadTuning = { ...all[threadId], updatedAt: Date.now() };

  if (patch.intent !== undefined) {
    if (patch.intent) next.intent = patch.intent;
    else delete next.intent;
  }
  if (patch.persona !== undefined) {
    if (patch.persona) next.persona = patch.persona;
    else delete next.persona;
  }
  if (!next.intent && !next.persona) delete all[threadId];
  else all[threadId] = next;
  writeAll(all);
}

/** The tokens a chat request carries for this thread, or undefined when it is untuned. */
export function threadTuningTokens(
  threadId: string | undefined
): { intentToken?: string; personaToken?: string } | undefined {
  const tuning = getThreadTuning(threadId);

  if (!tuning) return undefined;

  return {
    ...(tuning.intent ? { intentToken: tuning.intent.token } : {}),
    ...(tuning.persona ? { personaToken: tuning.persona.token } : {}),
  };
}

/** Reactive view of one thread's tuning; updates across components and tabs. */
export function useStoredThreadTuning(threadId: string | undefined): StoredThreadTuning | null {
  const [tuning, setTuning] = useState<StoredThreadTuning | null>(null);

  useEffect(() => {
    const sync = () => setTuning(getThreadTuning(threadId));
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) sync();
    };

    sync();
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener("storage", onStorage);

    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, [threadId]);

  return tuning;
}
