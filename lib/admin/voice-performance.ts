import { z } from "zod";

import { PERF_MAX_MS } from "@/lib/perf/events";
import { PERF_DURATIONS } from "@/lib/perf/journeys";
import {
  isP95Reliable,
  isPerfMigrationMissing,
  PERF_RANGES,
  type PerfRange,
  type PerfRpcClient,
} from "@/lib/perf/summary-core";
import {
  SPEAK_BACKGROUND_METRICS,
  type SpeakBackgroundMetric,
} from "@/lib/speak/background-metrics";

const HOUR_MS = 3_600_000;
const timing = z
  .union([z.number(), z.string().trim().min(1)])
  .transform(Number)
  .pipe(z.number().min(0).max(PERF_MAX_MS));
const Aggregate = z.object({
  phase: z.enum(SPEAK_BACKGROUND_METRICS),
  bucket: z.iso.datetime({ offset: true }).nullable(),
  samples: z.coerce.number().int().positive(),
  p50: timing,
  p95: timing,
});

type Summary = { samples: number; p50: number | null; p95: number | null };
export type VoiceTimingPoint = Summary & { bucket: number };
export type VoiceTimingSeries = Summary & {
  phase: SpeakBackgroundMetric;
  points: VoiceTimingPoint[];
};

type Result = { status: "pending" | "error" } | { status: "ok"; series: VoiceTimingSeries[] };

function summarize(row: z.infer<typeof Aggregate> | undefined): Summary {
  return {
    samples: row?.samples ?? 0,
    p50: row?.p50 ?? null,
    p95: row && isP95Reliable(row.samples) ? row.p95 : null,
  };
}

/** The whole-window quantiles come from Postgres separately. Never average bucket percentiles. */
export async function loadVoicePerformance(
  client: PerfRpcClient,
  range: PerfRange,
  now = Date.now()
): Promise<Result> {
  const hourly = range === "24h";
  const step = hourly ? HOUR_MS : HOUR_MS * 24;
  const count = PERF_RANGES[range] / step;
  const start = (Math.floor(now / step) - count + 1) * step;
  const { data, error } = await client.rpc("perf_speak_background", {
    p_since: new Date(start).toISOString(),
    p_hourly: hourly,
  });

  if (isPerfMigrationMissing(error)) return { status: "pending" };
  if (error || !Array.isArray(data)) return { status: "error" };

  const rows = new Map<SpeakBackgroundMetric, Map<number | null, z.infer<typeof Aggregate>>>();

  for (const raw of data) {
    const result = Aggregate.safeParse(raw);

    if (!result.success || result.data.p95 < result.data.p50) continue;
    const row = result.data;
    const bucket = row.bucket === null ? null : Date.parse(row.bucket);
    const group = rows.get(row.phase) ?? new Map();

    group.set(bucket, row);
    rows.set(row.phase, group);
  }

  const series = SPEAK_BACKGROUND_METRICS.flatMap((phase) => {
    const group = rows.get(phase);
    const total = group?.get(null);

    if (!total) return [];

    const points = Array.from({ length: count }, (_, index) => {
      const bucket = start + index * step;

      return { bucket, ...summarize(group?.get(bucket)) };
    });

    return [{ phase, ...summarize(total), points }];
  });

  if (data.length && !series.length) return { status: "error" };

  return { status: "ok", series };
}

export function initialVoiceMetric(series: VoiceTimingSeries[], requested?: string) {
  return (
    series.find(({ phase }) => phase === requested) ??
    series.find(({ phase }) => phase === PERF_DURATIONS.speakPlayback) ??
    series[0]
  );
}
