"use client";

import type { JevTypingResponse } from "@/lib/experiments/jev-typing/handler";
import type { JevTypingPreset, TypingAnswer } from "@/lib/experiments/jev-typing/questions";
import type { SchedulerSendResult } from "@/lib/experiments/jev-typing/scheduler";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { DecisionScheduler } from "@/lib/experiments/jev-typing/scheduler";
import { TypingTelemetry } from "@/lib/experiments/jev-typing/telemetry";

const ENDPOINT = "/api/sandbox/experiments/jev-typing";

export type SessionConfig = {
  rateHz: number;
  maxInFlight: number;
  abortSuperseded: boolean;
  wordGate: boolean;
  cache: boolean;
  preset: JevTypingPreset;
  paused: boolean;
};

export const DEFAULT_SESSION_CONFIG: SessionConfig = {
  rateHz: 10,
  maxInFlight: 4,
  abortSuperseded: false,
  wordGate: true,
  cache: true,
  preset: "compose",
  paused: false,
};

/** A request still open after this is cut; by then the draft has moved on. */
const REQUEST_TIMEOUT_MS = 3_000;

export type AppliedDecision = {
  seq: number;
  answers: TypingAnswer[];
  text: string;
  at: number;
};

/** Latest applied decision, read with `useSyncExternalStore` so only its view re-renders. */
class DecisionStore {
  private value: AppliedDecision | null = null;
  private listeners = new Set<() => void>();

  get = () => this.value;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  set(next: AppliedDecision | null) {
    this.value = next;
    for (const listener of this.listeners) listener();
  }
}

async function sendDraft(
  text: string,
  preset: JevTypingPreset,
  signal: AbortSignal
): Promise<SchedulerSendResult<TypingAnswer[]>> {
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, preset }),
    signal,
  });
  const body = (await response.json().catch(() => null)) as JevTypingResponse | null;

  if (!body?.ok) {
    return { ok: false, error: body && !body.ok ? body.error : `HTTP ${response.status}` };
  }

  return {
    ok: true,
    value: body.answers,
    costUsd: body.costUsd ?? undefined,
    gateMs: body.timings.gateMs,
    inputTokens: body.tokens?.input,
    outputTokens: body.tokens?.output,
    modelMs: body.timings.modelMs,
    serverMs: body.timings.serverMs,
  };
}

/**
 * One experiment session: telemetry, scheduler and the applied decision. Everything the
 * composer touches is a ref or a stable callback, so typing never re-renders the dashboard and
 * the dashboard never re-renders the composer.
 */
export function useJevTypingSession(config: SessionConfig) {
  const [sessionKey, setSessionKey] = useState(0);
  const textRef = useRef("");
  const configRef = useRef(config);
  const decisions = useRef(new DecisionStore()).current;
  const sessionRef = useRef<{
    telemetry: TypingTelemetry;
    scheduler: DecisionScheduler<TypingAnswer[]>;
  } | null>(null);

  configRef.current = config;

  useEffect(() => {
    const telemetry = new TypingTelemetry();
    const scheduler = new DecisionScheduler<TypingAnswer[]>(
      (text, signal) => sendDraft(text, configRef.current.preset, signal),
      (answers, seq, text) => decisions.set({ seq, answers, text, at: performance.now() }),
      telemetry,
      {
        minIntervalMs: 1000 / configRef.current.rateHz,
        maxInFlight: configRef.current.maxInFlight,
        abortSuperseded: configRef.current.abortSuperseded,
        wordGate: configRef.current.wordGate,
        cache: configRef.current.cache,
        timeoutMs: REQUEST_TIMEOUT_MS,
      }
    );

    sessionRef.current = { telemetry, scheduler };
    decisions.set(null);
    scheduler.setPaused(configRef.current.paused);
    if (textRef.current) scheduler.refresh(textRef.current);

    return () => {
      scheduler.dispose();
      sessionRef.current = null;
    };
  }, [sessionKey, decisions]);

  useEffect(() => {
    sessionRef.current?.scheduler.configure({
      minIntervalMs: 1000 / config.rateHz,
      maxInFlight: config.maxInFlight,
      abortSuperseded: config.abortSuperseded,
      wordGate: config.wordGate,
      cache: config.cache,
    });
  }, [config.rateHz, config.maxInFlight, config.abortSuperseded, config.wordGate, config.cache]);

  useEffect(() => {
    sessionRef.current?.scheduler.setPaused(config.paused);
  }, [config.paused]);

  useEffect(() => {
    decisions.set(null);
    sessionRef.current?.scheduler.refresh(textRef.current);
  }, [config.preset, decisions]);

  const onTextChange = useCallback(
    (text: string) => {
      textRef.current = text;
      sessionRef.current?.scheduler.push(text);
      if (!text.trim()) decisions.set(null);
    },
    [decisions]
  );

  const snapshot = useCallback(
    (now: number) => sessionRef.current?.telemetry.snapshot(now) ?? null,
    []
  );

  const reset = useCallback(() => setSessionKey((key) => key + 1), []);

  return { onTextChange, snapshot, reset, decisions, textRef, sessionKey };
}

export function useAppliedDecision(store: DecisionStore): AppliedDecision | null {
  return useSyncExternalStore(store.subscribe, store.get, () => null);
}

export type { DecisionStore };
