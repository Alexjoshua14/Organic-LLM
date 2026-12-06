"use client";

import type { AnimationEvent, RefObject } from "react";

import { useCallback, useEffect, useState } from "react";

/** A request that settles after this long pulses its control again to say how it went. */
export const LUMEN_RESULT_AFTER_MS = 2_000;

/** The controls `.organic-lumen-scope` lights; keep in step with `lumen.css`. */
export const LUMEN_SCOPE_CONTROL =
  ':is(button, summary, a[href], [role="button"], [role="switch"], [role="checkbox"])' +
  ":not(.composer-tool-chip, .organic-lumen-interactive, .home-composer-lumen-host *, :is(p, li, dd, td) a)";

/** Restart a one-shot attribute animation on `element`, and clear it when it ends. */
function replay(element: HTMLElement, name: string) {
  element.removeAttribute(name);
  // Reading layout lets the animation start again when the attribute returns.
  void element.offsetWidth;
  element.setAttribute(name, "");
  const done = (event: Event) => {
    if (event.target !== element) return;
    element.removeAttribute(name);
    element.removeEventListener("animationend", done);
  };

  element.addEventListener("animationend", done);
}

/** The control a press inside `root` landed on, if the scope lights it. */
export function lumenPressTarget(root: Element, target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const control = target.closest<HTMLElement>(LUMEN_SCOPE_CONTROL);

  if (!control || !root.contains(control)) return null;
  if (control.matches(':disabled, [aria-disabled="true"]')) return null;

  return control;
}

/** Pulse the Lumen of each control pressed inside the `.organic-lumen-scope` at `ref`. */
export function useLumenPress(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = ref.current;

    if (!root) return;
    const press = (event: MouseEvent) => {
      const control = lumenPressTarget(root, event.target);

      if (control) replay(control, "data-lumen-press");
    };

    root.addEventListener("click", press);

    return () => root.removeEventListener("click", press);
  }, [ref]);
}

export type LumenRequestResult = "success" | "failure";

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

  return {
    pending,
    result,
    track,
    props: {
      "data-lumen-pending": pending ? "" : undefined,
      "data-lumen-result": result ?? undefined,
      onAnimationEnd: (event: AnimationEvent<HTMLElement>) => {
        if (event.target === event.currentTarget && !pending && result) setResult(null);
      },
    },
  };
}
