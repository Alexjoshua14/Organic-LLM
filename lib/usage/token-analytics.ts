import { SURFACE_LABELS, type UsageSurface } from "./surfaces";

export const PROFILE_PAGE_SIZE = 20;

export type TokenTotals = {
  input: number;
  cached: number;
  uncached: number;
  unknown: number;
  output: number;
  calls: number;
  /** A breakdown of output. Never add this to output totals a second time. */
  reasoning: number | null;
  /** Original ledger charges in millionths of a US dollar. Null in legacy reports. */
  costMicros: number | null;
};
export type TokenBucket = TokenTotals & {
  day: string;
  surface: string;
  model: string;
  operation: string;
};
export type TokenAnalytics = { start: string; end: string; rows: TokenBucket[] };
export type ProfileUsage = Pick<TokenTotals, "input" | "output" | "calls"> & {
  ownerId: string;
  costMicros: number;
};
export type ProfileBreakdown = { profiles: ProfileUsage[]; hasMore: boolean };
export type ProfileQuery = {
  start: string;
  end: string;
  surface: string | null;
  model: string | null;
  offset: number;
};

export function surfaceLabel(surface: string) {
  if (surface === "strata") return "Strata";

  return Object.hasOwn(SURFACE_LABELS, surface)
    ? SURFACE_LABELS[surface as UsageSurface]
    : "Unclassified";
}

function emptyTotals(): TokenTotals {
  return {
    input: 0,
    cached: 0,
    uncached: 0,
    unknown: 0,
    output: 0,
    calls: 0,
    reasoning: 0,
    costMicros: 0,
  };
}

function add(sum: TokenTotals, row: TokenTotals) {
  sum.input += row.input;
  sum.cached += row.cached;
  sum.uncached += row.uncached;
  sum.unknown += row.unknown;
  sum.output += row.output;
  sum.calls += row.calls;
  sum.reasoning =
    sum.reasoning === null || row.reasoning === null ? null : sum.reasoning + row.reasoning;
  sum.costMicros =
    sum.costMicros === null || row.costMicros === null ? null : sum.costMicros + row.costMicros;
}

export function tokenTotals(rows: TokenTotals[]): TokenTotals {
  const sum = emptyTotals();

  for (const row of rows) add(sum, row);

  return sum;
}

export function cacheRate(row: TokenTotals): number | null {
  const known = row.cached + row.uncached;

  return known > 0 ? row.cached / known : null;
}

export function groupTokens(
  rows: TokenBucket[],
  dimension: "surface" | "model" | "day" | "operation"
) {
  const groups = new Map<string, TokenTotals>();

  for (const row of rows) {
    const key = row[dimension];
    const group = groups.get(key) ?? emptyTotals();

    add(group, row);
    groups.set(key, group);
  }

  return Array.from(groups, ([key, totals]) => ({ key, ...totals }));
}

export function dailyUsage(rows: TokenBucket[], start: string, days: number) {
  const buckets = new Map(groupTokens(rows, "day").map((row) => [row.key, row]));
  const firstDay = Date.parse(start);

  return Array.from({ length: days }, (_, index) => {
    const key = new Date(firstDay + index * 86_400_000).toISOString().slice(0, 10);

    return buckets.get(key) ?? { key, ...emptyTotals() };
  });
}

const detailedUsd = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});
const summaryUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function usageCost(micros: number | null, precise = false) {
  if (micros === null) return "Unavailable";

  return (precise || micros < 10_000 ? detailedUsd : summaryUsd).format(micros / 1_000_000);
}
