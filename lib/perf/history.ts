"use client";

import type { PerfEvent } from "./events";
import type { PerfTrace } from "./trace-store";

import { getPerfGeneration, isPerfReportingAllowed } from "./enabled";
import { perfRouteTemplate, perfTriggerKind } from "./events";
import { PERF_DURATIONS } from "./journeys";
import { reportPerfPhase } from "./report";

type HistoryContext = Pick<PerfEvent, "journey" | "route" | "trigger">;
const contexts = new WeakMap<HTMLElement, HistoryContext>();

/** Keep the coarse opening action with its own scroll surface. Never start a
 * second whole navigation for a request to prepend older messages. */
export function rememberChatJourney(scroller: HTMLElement, trace: PerfTrace) {
  if (!isPerfReportingAllowed()) return;
  contexts.set(scroller, {
    route: perfRouteTemplate(window.location.pathname),
    trigger: perfTriggerKind(trace.trigger),
    journey: trace.journey,
  });
}

export function measureEarlierMessages(scroller: HTMLElement | null, signal: AbortSignal) {
  if (!scroller || !isPerfReportingAllowed() || document.visibilityState === "hidden") return;
  const context = contexts.get(scroller);

  if (!context) return;
  const start = performance.now();
  const generation = getPerfGeneration();
  let hidden = false;
  const hide = () => {
    if (document.visibilityState === "hidden") hidden = true;
  };
  const cleanup = () => document.removeEventListener("visibilitychange", hide);

  document.addEventListener("visibilitychange", hide);
  signal.addEventListener("abort", cleanup, { once: true });

  return (received: number | null) => {
    cleanup();
    if (signal.aborted || hidden || !scroller.isConnected || generation !== getPerfGeneration())
      return;
    const end = performance.now();

    if (received == null) {
      reportPerfPhase(context, PERF_DURATIONS.historyError, end - start);

      return;
    }
    reportPerfPhase(context, PERF_DURATIONS.historyFetch, received - start);
    reportPerfPhase(context, PERF_DURATIONS.historyRender, end - received);
    reportPerfPhase(context, PERF_DURATIONS.historyReady, end - start);
  };
}
