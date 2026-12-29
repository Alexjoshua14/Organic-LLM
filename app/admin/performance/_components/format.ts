import type { PerfSummaryRow } from "@/lib/perf/summary-core";

import { PERF_CLS_PHASE, PERF_PHASE_LABELS } from "@/lib/perf/journeys";

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

export const formatNumber = (value: number) => number.format(value);
export const formatMs = (value: number | null) =>
  value === null ? "—" : `${formatNumber(value)} ms`;
const score = new Intl.NumberFormat("en-US", { maximumFractionDigits: 8 });

export const metricNumber = (value: number, phase: string) =>
  phase === PERF_CLS_PHASE ? score.format(value) : formatNumber(value);
export function measurement(value: number | null, phase: string) {
  if (value === null) return "—";

  return phase === PERF_CLS_PHASE ? metricNumber(value, phase) : formatMs(value);
}

export const formatShare = (ratio: number) => {
  if (ratio > 0 && ratio < 0.001) return "<0.1%";
  if (ratio < 1 && ratio > 0.999) return ">99.9%";

  return `${formatNumber(ratio * 100)}%`;
};

export const metricLabel = (row: PerfSummaryRow) => PERF_PHASE_LABELS[row.phase] ?? row.phase;
export const pageLabel = (route: string) => {
  switch (route) {
    case "/arcadia/[id]":
      return "Arcadia thread";
    case "/chat/[id]":
      return "Chat thread";
    case "/":
      return "Home";
    case "other":
      return "Other pages";
    default:
      return route;
  }
};
export const deviceLabel = (device: string) => (device === "mobile" ? "Mobile" : "Desktop");
