import "server-only";

import type { TokenBucket, ProfileQuery, ProfileBreakdown } from "@/lib/usage/token-analytics";

import { z } from "zod";

import { supabaseAdmin } from "@/lib/supabase/supabase-admin";
import { PROFILE_PAGE_SIZE, tokenTotals } from "@/lib/usage/token-analytics";

const PAGE_SIZE = 1_000;
const MAX_BUCKETS = 100_000;

// PostgREST may encode bigint as a decimal string. Null, unsafe integers and
// malformed data must fail the report, never silently turn into zero spend.
function count(value: unknown): number {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;

  if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 0)
    throw new Error("Invalid token aggregate");

  return n;
}

function normalize(row: Record<string, unknown>, legacy: boolean): TokenBucket {
  if (
    typeof row.day !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(row.day) ||
    typeof row.surface !== "string" ||
    typeof row.model !== "string" ||
    typeof row.operation !== "string"
  )
    throw new Error("Invalid token aggregate");
  const bucket = {
    day: row.day,
    surface: row.surface,
    model: row.model,
    operation: row.operation,
    input: count(row.input),
    cached: count(row.cached),
    uncached: count(row.uncached),
    unknown: count(row.unknown),
    output: count(row.output),
    calls: count(row.calls),
    reasoning: legacy ? null : count(row.reasoning),
    costMicros: legacy ? null : count(row.cost_micros),
  };

  if (bucket.cached + bucket.uncached + bucket.unknown !== bucket.input)
    throw new Error("Invalid token aggregate");

  return bucket;
}

/** The API supplies null only for an explicit admin app report. Page the grouped
 * results too, because the PostgREST row limit applies to RPC results. */
export async function readTokenAnalytics(
  owner: string | null,
  start: string,
  end: string
): Promise<TokenBucket[]> {
  const rows: TokenBucket[] = [];
  let legacy = false;

  for (let offset = 0; offset < MAX_BUCKETS; offset += PAGE_SIZE) {
    const args = { p_owner: owner, p_since: start, p_until: end };
    const query = () =>
      supabaseAdmin
        .rpc(legacy ? "admin_token_analytics" : "admin_usage_analytics", args)
        .range(offset, offset + PAGE_SIZE - 1);
    let result = await query();

    // An older environment can still serve its existing owner token report.
    // Never treat an absent app RPC or a broken later page as an empty result.
    if (offset === 0 && owner !== null && result.error?.code === "PGRST202") {
      legacy = true;
      result = await query();
    }
    const { data, error } = result;

    if (error || !Array.isArray(data)) throw new Error("Token aggregation failed");
    for (const row of data) rows.push(normalize(row, legacy));
    if (data.length < PAGE_SIZE) {
      for (const value of Object.values(tokenTotals(rows))) if (value !== null) count(value);

      return rows;
    }
  }
  throw new Error("Analytics range too large");
}

export async function readUsageProfiles({
  start,
  end,
  offset,
  surface,
  model,
}: ProfileQuery): Promise<ProfileBreakdown> {
  const { data, error } = await supabaseAdmin
    .rpc("admin_usage_profiles", {
      p_since: start,
      p_until: end,
      p_surface: surface,
      p_model: model,
    })
    .range(offset, offset + PROFILE_PAGE_SIZE);

  if (error || !Array.isArray(data)) throw new Error("Profile aggregation failed");

  return {
    hasMore: data.length > PROFILE_PAGE_SIZE,
    profiles: data.slice(0, PROFILE_PAGE_SIZE).map((row) => ({
      ownerId: z.uuid().parse(row.owner_id),
      calls: count(row.calls),
      input: count(row.input),
      output: count(row.output),
      costMicros: count(row.cost_micros),
    })),
  };
}
