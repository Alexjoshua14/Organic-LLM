"use client";

import { useCallback, useEffect, useRef } from "react";

import {
  readSubmitKey,
  type PendingSequence,
  type SubmitBinding,
  type SubmitKeyEvent,
} from "@/lib/core-input/submit-binding";

/**
 * How long a send sequence's first step (Ctrl+X in "Ctrl+X then Ctrl+S") stays armed. Long
 * enough for a deliberate second chord, short enough that a stray first chord doesn't send a
 * later keystroke. Approved range and reasoning: `docs/design/core-input-submit-key.md`.
 */
export const SUBMIT_SEQUENCE_TIMEOUT_MS = 1500;

export type SubmitKeyAction = "submit" | "hold" | "pass";

/** True only while `requestComposerSubmit` is dispatching its submit event. */
let keySubmitting = false;

/**
 * Submit the form the way the send button would; a disabled send button means not now. Every
 * caller is a send key, so the form's submit handlers can tell a key send from a click with
 * `isComposerKeySubmit` (the submit event is dispatched synchronously inside this call).
 */
export function requestComposerSubmit(form: HTMLFormElement | null | undefined) {
  const submit = form?.querySelector<HTMLButtonElement>('button[type="submit"]');

  if (!form || !submit || submit.disabled) return;
  keySubmitting = true;
  try {
    form.requestSubmit();
  } finally {
    keySubmitting = false;
  }
}

/** Read from a synchronous submit handler: did the send key cause this submit? */
export function isComposerKeySubmit(): boolean {
  return keySubmitting;
}

/**
 * Runs the composer's send key. `handle` says what a keydown means: send, swallow it (a
 * sequence's first step, or the binding's key repeating), or leave it alone. A pending sequence
 * expires after `SUBMIT_SEQUENCE_TIMEOUT_MS`, on `cancel` (the editor lost focus), when the
 * binding changes, and on unmount.
 */
export function useSubmitKeys(
  binding: SubmitBinding | undefined,
  onPendingChange?: (pending: boolean) => void
) {
  const pending = useRef<PendingSequence>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notify = useRef(onPendingChange);

  notify.current = onPendingChange;

  const setPending = useCallback((next: PendingSequence) => {
    // Unchanged (a modifier pressed between the steps): keep the original deadline.
    if (next === pending.current) return;
    const was = pending.current !== null;

    pending.current = next;
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
    if (next) {
      timer.current = setTimeout(() => {
        timer.current = null;
        pending.current = null;
        notify.current?.(false);
      }, SUBMIT_SEQUENCE_TIMEOUT_MS);
    }
    if (was !== (next !== null)) notify.current?.(next !== null);
  }, []);

  const cancel = useCallback(() => setPending(null), [setPending]);

  // A new binding starts from nothing.
  useEffect(() => cancel, [binding, cancel]);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    []
  );

  const handle = useCallback(
    (event: SubmitKeyEvent, options: { inCode?: boolean } = {}): SubmitKeyAction => {
      if (!binding) return "pass";
      const result = readSubmitKey(binding, pending.current, event, {
        now: Date.now(),
        timeoutMs: SUBMIT_SEQUENCE_TIMEOUT_MS,
        inCode: options.inCode,
      });

      setPending(result.pending);

      return result.action;
    },
    [binding, setPending]
  );

  return { handle, cancel };
}
