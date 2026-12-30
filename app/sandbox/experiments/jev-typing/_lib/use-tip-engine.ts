"use client";

import type { RefObject } from "react";
import type { JevTipResponse } from "@/lib/experiments/jev-typing/tips/handler";
import type { TipAnswer, TipPayload } from "@/lib/experiments/jev-typing/tips/engine";
import type { SendKey, ThreadLine, TipId } from "@/lib/experiments/jev-typing/tips/types";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";

import { TipEngine } from "@/lib/experiments/jev-typing/tips/engine";
import { TIP_IDS } from "@/lib/experiments/jev-typing/tips/types";

const ENDPOINT = "/api/sandbox/experiments/jev-typing/tip";
const DISMISSED_KEY = "organic-llm-experiments-jev-tips-dismissed-v1";
/** A tip call still open after this is dropped; the moment has passed. */
const TIP_TIMEOUT_MS = 3_000;

export type TipConfig = {
  enabled: ReadonlySet<TipId>;
  threshold: number;
  sendKey: SendKey;
  thread: readonly ThreadLine[];
};

function readDismissed(): TipId[] {
  try {
    const raw = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]") as unknown;

    return Array.isArray(raw) ? raw.filter((id): id is TipId => TIP_IDS.includes(id)) : [];
  } catch {
    return [];
  }
}

async function askTip(payload: TipPayload): Promise<TipAnswer> {
  const started = performance.now();
  const ms = () => Math.round(performance.now() - started);
  const response = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(TIP_TIMEOUT_MS),
  });
  const body = (await response.json().catch(() => null)) as JevTipResponse | null;

  if (!body?.ok) {
    return {
      ok: false,
      error: body && !body.ok ? body.error : `HTTP ${response.status}`,
      ms: ms(),
    };
  }

  return { ok: true, probability: body.probability, costUsd: body.costUsd, ms: ms() };
}

/** Synthetic Shift+Enter events we dispatch ourselves, so the capture listener lets them through. */
const synthetic = new WeakSet<Event>();

function requestSend(from: EventTarget | null) {
  const form = (from instanceof Element ? from : null)?.closest("form");
  const submit = form?.querySelector<HTMLButtonElement>('button[type="submit"]');

  if (form && submit && !submit.disabled) form.requestSubmit();
}

/**
 * Tip engine wired to the composer: key events are observed in the capture phase on the stage
 * (never re-rendering it), and the experiment's send-key setting is simulated there. With
 * Shift+Enter as the send key, plain Enter is rewritten into the editor's own Shift+Enter
 * (a line break) and Shift+Enter submits the form.
 */
export function useTipEngine(config: TipConfig, stageRef: RefObject<HTMLElement | null>) {
  const configRef = useRef(config);
  const [engine] = useState(
    () =>
      new TipEngine(
        askTip,
        configRef.current,
        typeof window === "undefined" ? [] : readDismissed(),
        (dismissed) => {
          try {
            localStorage.setItem(DISMISSED_KEY, JSON.stringify(dismissed));
          } catch {
            // Full storage: the dismissal still holds for this session.
          }
        }
      )
  );

  configRef.current = config;

  useEffect(() => {
    engine.configure(config);
  }, [engine, config]);

  useEffect(() => () => engine.dispose(), [engine]);

  useEffect(() => {
    const stage = stageRef.current;

    if (!stage) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (synthetic.has(event) || event.isComposing) return;

      const plain = !event.metaKey && !event.ctrlKey && !event.altKey;

      if (event.key === "Enter" && plain) {
        const shiftSends = configRef.current.sendKey === "shift-enter";

        engine.input(event.shiftKey ? "shift-enter" : "enter");
        if (!shiftSends) return;

        event.preventDefault();
        event.stopPropagation();

        if (event.shiftKey) {
          requestSend(event.target);

          return;
        }

        const lineBreak = new KeyboardEvent("keydown", {
          key: "Enter",
          code: "Enter",
          shiftKey: true,
          bubbles: true,
          cancelable: true,
        });

        synthetic.add(lineBreak);
        event.target?.dispatchEvent(lineBreak);

        return;
      }
      if (event.key === "Backspace" || event.key === "Delete") engine.input("delete");
      else if (event.key.length === 1 && plain) engine.input("insert");
    };
    const onPaste = () => engine.input("paste");

    stage.addEventListener("keydown", onKeyDown, true);
    stage.addEventListener("paste", onPaste, true);

    return () => {
      stage.removeEventListener("keydown", onKeyDown, true);
      stage.removeEventListener("paste", onPaste, true);
    };
  }, [engine, stageRef]);

  return engine;
}

export function useTipState(engine: TipEngine) {
  return useSyncExternalStore(engine.subscribe, engine.getState, engine.getState);
}

export { requestSend };
