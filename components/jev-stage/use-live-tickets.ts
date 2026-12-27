"use client";

import type { JevStageBundle } from "@/lib/jev-stage/schema";
import type { TicketReading, visibleTicketSources } from "@/lib/jev-stage/live-tickets";

import { useEffect, useMemo, useRef, useState } from "react";

import { nextTicketExpiry, projectTickets } from "@/lib/jev-stage/live-tickets";

function ticketContentInUse(root: HTMLElement) {
  const selection = window.getSelection();

  for (const element of root.querySelectorAll(".stage-piece:not([hidden]), .stage-response")) {
    if (
      element.contains(document.activeElement) ||
      element.matches(':hover, [data-selected="true"]') ||
      element.querySelector('.stage-response-expand[aria-pressed="true"]')
    )
      return true;
    if (selection && !selection.isCollapsed) {
      for (let i = 0; i < selection.rangeCount; i++) {
        if (selection.getRangeAt(i).intersectsNode(element)) return true;
      }
    }
  }

  return false;
}

export function useLiveTickets(
  bundle: JevStageBundle,
  sources: ReturnType<typeof visibleTicketSources>,
  reading?: TicketReading
) {
  const ticketRoot = useRef<HTMLDivElement>(null);
  const [display, setDisplay] = useState(() => ({ reading, now: Date.now() }));

  useEffect(() => {
    if (!sources.snapshots.length && !sources.displayedIds.length && !reading) {
      setDisplay((previous) => (previous.reading ? { reading, now: Date.now() } : previous));

      return;
    }
    const root = ticketRoot.current;
    let timer: number | undefined;
    let waiting = false;

    function refresh() {
      waiting = !!root && ticketContentInUse(root);
      if (waiting) return;
      window.clearTimeout(timer);
      const now = Date.now();

      setDisplay({ reading, now });
      const expiry = nextTicketExpiry(sources.snapshots, now, reading);

      if (Number.isFinite(expiry)) timer = window.setTimeout(refresh, Math.max(0, expiry - now));
    }
    // Only listen for the end of an interaction while an update is waiting.
    function retry(event: Event) {
      if (!waiting) return;
      if (event.type === "selectionchange") {
        refresh();

        return;
      }
      // Pointer and focus events can fire before the destination receives focus.
      window.clearTimeout(timer);
      timer = window.setTimeout(refresh, 0);
    }
    refresh();
    root?.addEventListener("focusout", retry);
    root?.addEventListener("pointerout", retry);
    root?.addEventListener("click", retry);
    document.addEventListener("selectionchange", retry);

    return () => {
      window.clearTimeout(timer);
      root?.removeEventListener("focusout", retry);
      root?.removeEventListener("pointerout", retry);
      root?.removeEventListener("click", retry);
      document.removeEventListener("selectionchange", retry);
    };
  }, [sources, reading]);

  const state = useMemo(
    () => projectTickets(bundle, sources, display.now, display.reading),
    [bundle, sources, display]
  );

  return { ticketRoot, state, tickets: display.reading?.byId };
}
