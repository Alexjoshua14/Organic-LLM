import type { PerfRange, PerfStats, PerfSummaryRow } from "./summary-core";

import {
  PERF_CLS_GUIDE,
  PERF_MIN_SAMPLES_P95,
  PERF_MIN_SAMPLES_P99,
  perfBudgetFor,
} from "./budgets";
import { PERF_CLS_PHASE, PERF_DURATIONS, PERF_PHASES } from "./journeys";

export const RANGE_LABELS: Record<PerfRange, string> = {
  "24h": "24 hours",
  "7d": "7 days",
  "30d": "30 days",
};

export const SAMPLE_FLOORS = {
  p50: 1,
  p75: 4,
  p95: PERF_MIN_SAMPLES_P95,
  p99: PERF_MIN_SAMPLES_P99,
};
export type Percentile = keyof typeof SAMPLE_FLOORS;
export const PERCENTILES = Object.keys(SAMPLE_FLOORS) as Percentile[];

export function percentile(stats: PerfStats, level: Percentile): number | null {
  return stats.samples >= SAMPLE_FLOORS[level] ? stats[level] : null;
}

// web.dev/articles/{vitals,fcp,ttfb}. Apply these guides to document p75,
// independently of Organic's interaction budget and the CI benchmark.
export const VITAL_GUIDES: ReadonlyMap<string, { name: string; target: number }> = new Map([
  [PERF_PHASES.vitalTtfb, { name: "TTFB", target: 800 }],
  [PERF_PHASES.vitalFcp, { name: "FCP", target: 1800 }],
  [PERF_PHASES.vitalLcp, { name: "LCP", target: 2500 }],
  [PERF_PHASES.vitalInp, { name: "INP", target: 200 }],
  [PERF_CLS_PHASE, { name: "CLS", target: PERF_CLS_GUIDE }],
]);

export function metricTarget(row: PerfSummaryRow) {
  if (row.kind === "journey" || row.phase === PERF_DURATIONS.historyReady)
    return perfBudgetFor(row.journey);

  return VITAL_GUIDES.get(row.phase)?.target ?? null;
}

export function metricKey(row: PerfSummaryRow) {
  return `${row.journey}:${row.kind}:${row.phase}`;
}

export function performanceHref(range: PerfRange, row?: PerfSummaryRow) {
  const params = new URLSearchParams({ range });

  if (row) {
    params.set("metric", metricKey(row));
    params.set("route", row.route);
    params.set("device", row.device);
  }

  return `/admin/performance?${params}`;
}

export type PerfFilters = Partial<
  Record<"range" | "metric" | "route" | "device", string | string[]>
>;

function priority(row: PerfSummaryRow) {
  if (row.kind === "journey") {
    if (row.phase !== PERF_PHASES.chatUsable) return 3;
    if (row.journey === "thread-switch") return row.route === "/arcadia/[id]" ? 0 : 1;

    return 2;
  }

  return VITAL_GUIDES.has(row.phase) ? 4 : 5;
}

/** Never combine percentiles or silently substitute a different series after a range change. */
export function selectPerformanceRow(rows: PerfSummaryRow[], filters: PerfFilters) {
  return rows
    .filter(
      (row) =>
        (filters.metric === undefined || filters.metric === metricKey(row)) &&
        (filters.route === undefined || filters.route === row.route) &&
        (filters.device === undefined || filters.device === row.device)
    )
    .sort((a, b) => priority(a) - priority(b) || b.samples - a.samples)[0];
}

/** Select the same cohort when switching metrics, then preserve the route if possible. */
export function closestRow(rows: PerfSummaryRow[], selected: PerfSummaryRow) {
  const rank = (row: PerfSummaryRow) =>
    Number(row.route === selected.route) * 2 + Number(row.device === selected.device);

  return rows.slice().sort((a, b) => rank(b) - rank(a) || b.samples - a.samples)[0];
}
