/**
 * Dashboard timing and formatting for the Jev typing experiment. The readouts refresh on their
 * own slow tick, apart from the composer, so typing never pays for a dashboard render.
 */

/** Tiles, timeline and latency strip refresh at about 6 Hz. */
export const DASHBOARD_TICK_MS = 160;
/** The cost total retargets at most twice a second so its count-up can settle between steps. */
export const COST_RETARGET_MS = 500;
/** Count-up length for the cost total; shorter than the retarget interval. */
export const COST_COUNT_MS = 420;
/** Width of the request waterfall. */
export const TIMELINE_WINDOW_MS = 6_000;
/** Latency strip scale ceiling rounds up to this step, so it rescales rarely. */
export const LATENCY_SCALE_STEP_MS = 250;
/** Latency strip: how many recent answered decisions it plots. */
export const LATENCY_STRIP_SAMPLES = 120;

/** Cost is animated as an integer count of micro-dollars. */
export const MICRO_USD = 1_000_000;

export function formatUsd(usd: number): string {
  if (usd === 0) return "$0";
  if (usd < 0.01) return `$${usd.toFixed(6)}`;
  if (usd < 100) return `$${usd.toFixed(4)}`;

  return `$${usd.toFixed(2)}`;
}

export function formatMs(ms: number | null | undefined): string {
  if (ms == null) return "—";

  return ms < 10 ? ms.toFixed(1) : String(Math.round(ms));
}

export function formatPct(value: number | null): string {
  if (value == null) return "—";

  return `${(value * 100).toFixed(value === 1 ? 0 : 1)}%`;
}

/** Greedy lanes so concurrent requests stack instead of overlapping. */
export function assignLanes<T extends { startedAt: number; endedAt?: number }>(
  records: readonly T[],
  now: number
): { record: T; lane: number }[] {
  const laneEnds: number[] = [];

  return [...records]
    .sort((a, b) => a.startedAt - b.startedAt)
    .map((record) => {
      let lane = laneEnds.findIndex((end) => end <= record.startedAt);

      if (lane === -1) lane = laneEnds.length;
      laneEnds[lane] = record.endedAt ?? now;

      return { record, lane };
    });
}
