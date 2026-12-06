"use client";

import type { AnimationEvent, RefObject } from "react";

import { useCallback, useEffect, useRef, useState } from "react";

/** A request that settles after this long pulses its control again to say how it went. */
export const LUMEN_RESULT_AFTER_MS = 2_000;

/**
 * Upper bound for a press pulse (`--cl-lumen-pulse-duration` is 400ms). The press attribute is
 * cleared by then even when no animation ran, such as for a light-mode control with keyboard focus.
 */
export const LUMEN_PRESS_CLEAR_MS = 1_000;

/** The controls `.organic-lumen-scope` lights; keep in step with `lumen.css`. */
export const LUMEN_SCOPE_CONTROL =
  ':is(button, summary, a[href], [role="button"], [role="switch"], [role="checkbox"])' +
  ":not(.composer-tool-chip, .organic-lumen-interactive, .home-composer-lumen-host *, :is(p, li, dd, td) a)";

const PRESS = "data-lumen-press";
const pressing = new WeakMap<HTMLElement, () => void>();

/** Restart the press pulse on `element`. One timer and listener per element, always cleared. */
function replayPress(element: HTMLElement) {
  pressing.get(element)?.();
  // Reading layout lets the animation start again when the attribute returns.
  void element.offsetWidth;
  element.setAttribute(PRESS, "");
  const clear = () => {
    window.clearTimeout(timer);
    element.removeEventListener("animationend", ended);
    element.removeAttribute(PRESS);
    pressing.delete(element);
  };
  const ended = (event: Event) => {
    if (event.target === element) clear();
  };
  const timer = window.setTimeout(clear, LUMEN_PRESS_CLEAR_MS);

  element.addEventListener("animationend", ended);
  pressing.set(element, clear);
}

/** The control a press inside `root` landed on, if the scope lights it. */
export function lumenPressTarget(root: Element, target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const control = target.closest<HTMLElement>(LUMEN_SCOPE_CONTROL);

  if (!control || !root.contains(control)) return null;
  if (control.matches(':disabled, [aria-disabled="true"]')) return null;

  return control;
}

/**
 * Pulse the Lumen of each control pressed inside the `.organic-lumen-scope` at `ref`. With reduced
 * motion there is no pulse, so nothing is marked.
 */
export function useLumenPress(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;

    if (!root) return;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const press = (event: MouseEvent) => {
      if (reduced?.matches) return;
      const control = lumenPressTarget(root, event.target);

      if (control) replayPress(control);
    };

    root.addEventListener("click", press);

    return () => root.removeEventListener("click", press);
  }, [ref]);
}

export type LumenRequestResult = "success" | "failure";

function lumenProps(
  pending: boolean,
  result: LumenRequestResult | null,
  clearResult: () => void
) {
  return {
    "data-lumen-pending": pending ? "" : undefined,
    "data-lumen-result": result ?? undefined,
    onAnimationEnd: (event: AnimationEvent<HTMLElement>) => {
      if (event.target === event.currentTarget && !pending && result) clearResult();
    },
  };
}

/**
 * Lumen for one control's request. Spread `props` on the control and wrap the request in
 * `track`: the light breathes while it is pending, and a request slower than
 * `LUMEN_RESULT_AFTER_MS` pulses once for success or twice for failure when it settles.
 */
export function useLumenRequest() {
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<LumenRequestResult | null>(null);

  const track = useCallback(
    async <T>(request: Promise<T>, succeeded: (value: T) => boolean = () => true): Promise<T> => {
      const started = Date.now();
      const settle = (ok: boolean) => {
        setPending(false);
        if (Date.now() - started > LUMEN_RESULT_AFTER_MS) setResult(ok ? "success" : "failure");
      };

      setPending(true);
      setResult(null);
      try {
        const value = await request;

        settle(succeeded(value));

        return value;
      } catch (error) {
        settle(false);
        throw error;
      }
    },
    []
  );

  return { pending, result, track, props: lumenProps(pending, result, () => setResult(null)) };
}

/**
 * Lumen for work a control stands for but doesn't own, such as an agent's turn, whose button may
 * not be the one that started it. Spread `props` on a control that stays mounted. It breathes while
 * `pending`. When the work took longer than `LUMEN_RESULT_AFTER_MS`, it pulses once if `failed`
 * is false as the work settles and twice if it is true. Pass every transport, model or decision
 * error as `failed`: a settle is never reported as success on its own.
 */
export function useLumenActivity(
  pending: boolean,
  failed: boolean,
  afterMs: number = LUMEN_RESULT_AFTER_MS
) {
  const started = useRef<number | null>(null);
  const failedRef = useRef(failed);
  const [result, setResult] = useState<LumenRequestResult | null>(null);

  useEffect(() => {
    failedRef.current = failed;
  }, [failed]);

  useEffect(() => {
    if (pending) {
      started.current = Date.now();

      return;
    }
    if (started.current === null) return;
    const slow = Date.now() - started.current > afterMs;

    started.current = null;
    if (!slow) return;
    // Deferred past the settling render, so an error that lands with it still counts.
    const timer = window.setTimeout(
      () => setResult(failedRef.current ? "failure" : "success"),
      0
    );

    return () => window.clearTimeout(timer);
  }, [pending, afterMs]);

  return { result, props: lumenProps(pending, pending ? null : result, () => setResult(null)) };
}
