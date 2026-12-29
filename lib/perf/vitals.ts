"use client";

import type { PerfRoute } from "./events";

import { getPerfGeneration, isPerfReportingAllowed } from "./enabled";
import { PERF_CLS_PHASE, PERF_PHASES } from "./journeys";
import { reportPerfPhase } from "./report";

export const VITAL_PHASES = {
  TTFB: PERF_PHASES.vitalTtfb,
  FCP: PERF_PHASES.vitalFcp,
  LCP: PERF_PHASES.vitalLcp,
  INP: PERF_PHASES.vitalInp,
  CLS: PERF_CLS_PHASE,
} as const;

type Reading = { name: string; value: number; navigationType?: string };

/**
 * A document may have navigated to a different thread by the first input or
 * pagehide. Attribute the browser metric to the original template, never the
 * currently active transition. No entries, metric ids or attribution data.
 */
export function documentReporter(route: PerfRoute) {
  const generation = getPerfGeneration();
  const sent = new Set<string>();

  return ({ name, value, navigationType }: Reading) => {
    if (generation !== getPerfGeneration() || !isPerfReportingAllowed()) return;
    if (navigationType === "soft-navigation" || navigationType === "back-forward-cache") return;
    if (!Object.hasOwn(VITAL_PHASES, name) || sent.has(name)) return;
    if (!Number.isFinite(value) || value < 0) return;
    sent.add(name);
    reportPerfPhase(
      { journey: "load", trigger: "document", route },
      VITAL_PHASES[name as keyof typeof VITAL_PHASES],
      value
    );
  };
}
