import { z } from "zod";

import { PERF_CLS_PHASE } from "./journeys";
import { PERF_MAX_CLS, PERF_BUILD_PATTERN, PERF_CONNECTIONS, PERF_TRIGGERS } from "./events";
import {
  isMissing,
  PerfStatsSchema,
  type PerfRange,
  type PerfSummaryRow,
  type RpcClient,
} from "./summary-core";
import { metricTarget } from "./dashboard";

const dimensions = z.discriminatedUnion("dimension", [
  z.object({ dimension: z.literal("time"), bucket: z.string() }),
  z.object({ dimension: z.literal("build"), bucket: z.string().regex(PERF_BUILD_PATTERN) }),
  z.object({ dimension: z.literal("conn"), bucket: z.enum(PERF_CONNECTIONS) }),
  z.object({ dimension: z.literal("trigger"), bucket: z.enum(PERF_TRIGGERS) }),
]);
const insightSchema = dimensions.and(PerfStatsSchema);

export type PerfInsight = z.infer<typeof insightSchema>;

export type PerfInsights = { status: "ok"; rows: PerfInsight[] } | { status: "pending" | "error" };

const HOUR = 3_600_000;

/** Keys match the UTC hour buckets at ingest. Include partial days and leave holes intact. */
export function timeBuckets(range: PerfRange, since: string, now: number) {
  const hourly = range === "24h";
  const buckets = new Set<string>();

  for (let t = Math.ceil(Date.parse(since) / HOUR) * HOUR; t <= now; t += HOUR) {
    buckets.add(new Date(t).toISOString().slice(0, hourly ? 13 : 10));
  }

  return Array.from(buckets);
}

/** Only called with a validated summary row, never raw URL filters. */
export async function loadPerfInsights(
  client: RpcClient,
  selected: PerfSummaryRow,
  range: PerfRange,
  since: string,
  now: number
): Promise<PerfInsights> {
  try {
    const { data, error } = await client.rpc("perf_insights", {
      p_since: since,
      p_until: new Date(now).toISOString(),
      p_hourly: range === "24h",
      p_journey: selected.journey,
      p_kind: selected.kind,
      p_phase: selected.phase,
      p_route: selected.route,
      p_device: selected.device,
      p_target: metricTarget(selected) ?? 0,
    });

    if (isMissing(error)) return { status: "pending" };
    if (error || !Array.isArray(data)) return { status: "error" };

    const valid = new Set(timeBuckets(range, since, now));
    const rows: PerfInsight[] = [];

    for (const raw of data) {
      const result = insightSchema.safeParse(raw);

      if (!result.success) continue;
      const row = result.data;

      if (row.dimension === "time" && !valid.has(row.bucket)) continue;
      if (selected.phase === PERF_CLS_PHASE && row.p99 > PERF_MAX_CLS) continue;
      rows.push(row);
    }

    return { status: "ok", rows };
  } catch {
    return { status: "error" };
  }
}
