"use client";

import { useEffect, useRef } from "react";

/** Height of the multiagent header, for the chat to clear it while it floats over the transcript. */
export const MULTITASK_HEADER_HEIGHT_VAR = "--arcadia-header-height";

/**
 * Stands in until the header has been measured, and whenever it cannot be (no layout yet, no
 * ResizeObserver). One recipient row (size-14 plus p-1), the bottom inset, and the same
 * safe-area clearance as the phone header. The first measured frame should agree.
 */
export const MULTITASK_HEADER_HEIGHT_FALLBACK =
  "calc(var(--spacing) * 17 + max(var(--spacing), var(--workspace-chrome-top)))";

/** Value for the variable before the effect has run (server render and first client paint). */
export function multitaskHeaderInsetInitial(overlay: boolean): string {
  return overlay ? MULTITASK_HEADER_HEIGHT_FALLBACK : "0px";
}

/**
 * Publishes the header's measured height as {@link MULTITASK_HEADER_HEIGHT_VAR} on the dashboard
 * root, the way the composer dock publishes `--arcadia-composer-height`. While the header is in
 * flow (`overlay` false) the chat already starts below it, so the inset is 0px.
 */
export function useMultitaskHeaderInset(overlay: boolean) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    const header = headerRef.current;

    // The dashboard already renders the in-flow inset. Writing it a second time invalidates
    // inherited styles across the entire conversation.
    if (!root || !overlay || !header) return;

    const update = () => {
      const height = header.offsetHeight;

      root.style.setProperty(
        MULTITASK_HEADER_HEIGHT_VAR,
        height > 0 ? `${height}px` : MULTITASK_HEADER_HEIGHT_FALLBACK
      );
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);

    update();
    observer?.observe(header);

    return () => observer?.disconnect();
  }, [overlay]);

  return { rootRef, headerRef };
}
