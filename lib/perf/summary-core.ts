import { z } from "zod";

import {
  PERF_CLS_GUIDE,
  PERF_MIN_SAMPLES_P95,
  PERF_MIN_SAMPLES_P99,
  PERF_DEFAULT_BUDGET_MS,
  perfBudgetFor,
} from "./budgets";
import {
  PERF_DEVICES,
  PERF_EVENT_KINDS,
  PERF_ROUTES,
  PERF_MAX_CLS,
  PERF_MAX_MS,
  PERF_REPORTABLE_PHASES,
} from "./events";
import { PERF_CLS_PHASE, PERF_NAVIGATION_JOURNEYS, type PerfJourneyId } from "./journeys";

/**
 * Aggregates only. Everything here reads the database's percentile functions (which return one row
 * per group, never an event), validates each row against the same closed lists the events use, and
 * drops anything that does not fit. It takes the client as an argument so the admin page and tests
 * share it; the page, not this module, is responsible for authorizing the caller.
 */

export const PERF_RANGES = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
} as const;
export type PerfRange = keyof typeof PERF_RANGES;

export function parsePerfRange(value: unknown): PerfRange {
  return value === "24h" || value === "30d" ? value : "7d";
}

// PostgREST may encode a PostgreSQL numeric as a decimal string. Never
// coerce null, booleans, whitespace or malformed values to zero.
const num = z
  .union([z.number(), z.string().regex(/^\d+(?:\.\d+)?$/)])
  .pipe(z.coerce.number<string | number>().finite().nonnegative());
const count = num.pipe(z.number().int().positive().safe());
const ms = num.pipe(z.number().max(PERF_MAX_MS));

export const PerfStatsSchema = z
  .object({
    samples: count,
    p50: ms,
    p75: ms,
    p95: ms,
    p99: ms,
    within_budget: num.pipe(z.number().max(1)),
  })
  .refine(({ p50, p75, p95, p99 }) => p50 <= p75 && p75 <= p95 && p95 <= p99)
  .transform(({ within_budget, ...stats }) => ({ ...stats, withinBudget: within_budget }));

const SummaryRowSchema = z
  .object({
    journey: z.enum(PERF_NAVIGATION_JOURNEYS),
    phase: z.string().refine((value) => PERF_REPORTABLE_PHASES.includes(value)),
    kind: z.enum(PERF_EVENT_KINDS),
    route: z.enum(PERF_ROUTES),
    device: z.enum(PERF_DEVICES),
  })
  .and(PerfStatsSchema);

const LayoutRowSchema = z
  .object({
    journey: z.literal("load"),
    phase: z.literal(PERF_CLS_PHASE),
    kind: z.literal("phase"),
    route: z.enum(PERF_ROUTES),
    device: z.enum(PERF_DEVICES),
  })
  .and(PerfStatsSchema)
  .refine((row) => row.p99 <= PERF_MAX_CLS);

const DailyRowSchema = z
  .object({
    day: z.iso.date(),
    journey: z.enum(PERF_NAVIGATION_JOURNEYS),
    samples: count,
    p50: ms,
    p95: ms,
  })
  .refine(({ p50, p95 }) => p50 <= p95);

export type PerfStats = z.infer<typeof PerfStatsSchema>;
export type PerfSummaryRow = z.infer<typeof SummaryRowSchema>;
export type PerfDailyRow = z.infer<typeof DailyRowSchema>;

export type LayoutStatus = "ok" | "pending" | "error";
export type PerfSummaryResult =
  | {
      status: "ok";
      since: string;
      rows: PerfSummaryRow[];
      daily: PerfDailyRow[];
      layout: LayoutStatus;
    }
  /** The migration has not been applied, so there is nothing to read yet. */
  | { status: "pending" }
  | { status: "error" };

export type RpcClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>
  ) => PromiseLike<{ data: unknown; error: { code?: string } | null }>;
};

export const isMissing = (error: { code?: string } | null) =>
  error?.code === "42883" ||
  error?.code === "42P01" ||
  error?.code === "PGRST202" ||
  error?.code === "PGRST205";

// Keep layout failures independent of the existing millisecond summaries during rollout.
async function layoutSummary(
  client: RpcClient,
  since: string
): Promise<{ status: LayoutStatus; rows: PerfSummaryRow[] }> {
  try {
    const { data, error } = await client.rpc("perf_cls_summary", {
      p_since: since,
      p_threshold: PERF_CLS_GUIDE,
    });

    if (isMissing(error)) return { status: "pending", rows: [] };
    if (error || !Array.isArray(data)) return { status: "error", rows: [] };

    return {
      status: "ok",
      rows: data.flatMap((raw) => {
        const parsed = LayoutRowSchema.safeParse(raw);

        return parsed.success ? [parsed.data] : [];
      }),
    };
  } catch {
    return { status: "error", rows: [] };
  }
}

export async function loadPerfSummary(
  client: RpcClient,
  range: PerfRange,
  now: number = Date.now()
): Promise<PerfSummaryResult> {
  const since = new Date(now - PERF_RANGES[range]).toISOString();

  try {
    const [summary, daily, layout] = await Promise.all([
      client.rpc("perf_summary", { p_since: since, p_budget_ms: PERF_DEFAULT_BUDGET_MS }),
      client.rpc("perf_daily", { p_since: since }),
      layoutSummary(client, since),
    ]);

    if (isMissing(summary.error) || isMissing(daily.error)) return { status: "pending" };
    if (summary.error || daily.error || !Array.isArray(summary.data) || !Array.isArray(daily.data))
      return { status: "error" };

    const rows: PerfSummaryRow[] = [];

    for (const raw of summary.data) {
      const parsed = SummaryRowSchema.safeParse(raw);

      if (parsed.success) rows.push(parsed.data);
    }

    const dailyRows: PerfDailyRow[] = [];
    const today = new Date(now).toISOString().slice(0, 10);

    for (const raw of daily.data) {
      const parsed = DailyRowSchema.safeParse(raw);

      if (parsed.success && parsed.data.day >= since.slice(0, 10) && parsed.data.day <= today)
        dailyRows.push(parsed.data);
    }

    return {
      status: "ok",
      since,
      rows: rows.concat(layout.rows),
      daily: dailyRows,
      layout: layout.status,
    };
  } catch {
    return { status: "error" };
  }
}

export type PerfVerdict =
  | { level: "p99" | "p95"; pass: boolean }
  /** Too few samples for even p95: say so rather than guess. */
  | { level: "none"; pass: null };

/** Judges a row at the highest percentile its sample count can support. */
export function perfVerdict(row: PerfSummaryRow): PerfVerdict {
  const budget = perfBudgetFor(row.journey);

  if (row.samples >= PERF_MIN_SAMPLES_P99) return { level: "p99", pass: row.p99 <= budget };
  if (row.samples >= PERF_MIN_SAMPLES_P95) return { level: "p95", pass: row.p95 <= budget };

  return { level: "none", pass: null };
}

export const isP95Reliable = (samples: number) => samples >= PERF_MIN_SAMPLES_P95;
export const isP99Reliable = (samples: number) => samples >= PERF_MIN_SAMPLES_P99;

/**
 * Daily p95 values for a journey, with days that have too few samples left as gaps. A p95 from a
 * handful of events is the worst single event, so it is never drawn as a trend point.
 */
export function reliableDailyP95(daily: readonly PerfDailyRow[], journey: PerfJourneyId) {
  return daily
    .filter((d) => d.journey === journey)
    .sort((a, b) => a.day.localeCompare(b.day))
    .map((d) => ({
      day: d.day,
      p50: d.p50,
      p95: isP95Reliable(d.samples) ? d.p95 : null,
      samples: d.samples,
    }));
}
