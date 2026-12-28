import "server-only";

import type {
  ProfileBreakdown,
  ProfileQuery,
  ProfileUsage,
  TokenBucket,
} from "@/lib/usage/token-analytics";

import { z } from "zod";

import { supabaseAdmin } from "@/lib/supabase/supabase-admin";
import { PROFILE_PAGE_SIZE, tokenTotals } from "@/lib/usage/token-analytics";

// A preview may have the usage ledger before it has the grouped report functions.
// Bound the service-role transfer and reject incomplete scans instead of presenting
// a partial total. Production aggregation stays in PostgreSQL.
const PAGE_SIZE = 1_000;
const MAX_EVENTS = 5_000;
const columns =
  "created_at,surface,operation,route,model_id,input_tokens,cached_input_tokens,cache_reported,output_tokens,reasoning_tokens,audio_input_tokens,audio_output_tokens,cost_usd";
const count = z.number().int().nonnegative();
const eventSchema = z.object({
  created_at: z.string(),
  surface: z.string().nullable(),
  operation: z.string().nullable(),
  route: z.string().nullable(),
  model_id: z.string(),
  input_tokens: count,
  cached_input_tokens: count,
  cache_reported: z.boolean().nullable(),
  output_tokens: count,
  reasoning_tokens: count,
  audio_input_tokens: count,
  audio_output_tokens: count,
  cost_usd: z.union([
    z.number().nonnegative(),
    z
      .string()
      .regex(/^\d+(\.\d{1,6})?$/)
      .transform(Number),
  ]),
  owner_id: z.uuid().optional(),
});

type Event = z.infer<typeof eventSchema>;

// Mirrors admin_usage_surface, including the former chat mapping.
function surfaceFor(event: Event) {
  if (
    /^(llm\/)?strata/.test(event.operation ?? "") ||
    /^\/api\/(prototypes\/)?strata(\/|$)/.test(event.route ?? "") ||
    (event.surface === "stage" && event.operation === "chat" && event.route === "/api/chat")
  )
    return "strata";

  return event.surface ?? "unknown";
}

async function scan(
  {
    start,
    end,
    owner,
    profiles,
    model,
  }: {
    start: string;
    end: string;
    owner: string | null;
    profiles: boolean;
    model?: string | null;
  },
  visit: (event: Event) => void
): Promise<boolean> {
  let offset = 0;
  let total: number | null = null;

  while (total === null || offset < total) {
    let query = supabaseAdmin
      .from("llm_usage_events")
      .select(profiles ? `${columns},owner_id` : columns, total === null ? { count: "exact" } : {})
      .gte("created_at", start)
      .lt("created_at", end);

    if (owner !== null) query = query.eq("owner_id", owner);
    if (model) query = query.eq("model_id", model);
    const result = await query
      .order("created_at")
      .order("id")
      .range(offset, offset + PAGE_SIZE - 1);

    if (result.error || !Array.isArray(result.data)) throw new Error("Usage read failed");
    if (total === null) {
      total = count.parse(result.count);
      if (total > MAX_EVENTS) return false;
    }
    if ((!result.data.length && offset < total) || offset + result.data.length > total)
      throw new Error("Incomplete usage read");
    for (const raw of result.data) visit(eventSchema.parse(raw));
    offset += result.data.length;
  }

  return true;
}

function amounts(row: Event) {
  return {
    input: row.input_tokens + row.audio_input_tokens,
    output: row.output_tokens + row.audio_output_tokens,
    calls: 1,
    costMicros: count.parse(Math.round(row.cost_usd * 1_000_000)),
  };
}

export async function readSmallUsageWindow(
  owner: string | null,
  start: string,
  end: string
): Promise<TokenBucket[] | null> {
  const buckets = new Map<string, TokenBucket>();
  const complete = await scan({ start, end, owner, profiles: false }, (event) => {
    const dimensions = {
      day: new Date(event.created_at).toISOString().slice(0, 10),
      surface: surfaceFor(event),
      model: event.model_id,
      operation: event.operation ?? "unclassified",
    };
    const key = JSON.stringify(dimensions);
    const known =
      event.cache_reported === true &&
      event.cached_input_tokens <= event.input_tokens &&
      event.audio_input_tokens === 0;
    const usage = amounts(event);
    const row = {
      ...dimensions,
      ...usage,
      reasoning: event.reasoning_tokens,
      cached: known ? event.cached_input_tokens : 0,
      uncached: known ? event.input_tokens - event.cached_input_tokens : 0,
      unknown: known ? 0 : usage.input,
    };
    const previous = buckets.get(key);

    buckets.set(key, previous ? { ...dimensions, ...tokenTotals([previous, row]) } : row);
  });

  return complete ? Array.from(buckets.values()) : null;
}

export async function readSmallProfileWindow({
  start,
  end,
  model,
  surface,
  offset,
}: ProfileQuery): Promise<ProfileBreakdown> {
  const groups = new Map<string, ProfileUsage>();
  const complete = await scan({ start, end, owner: null, profiles: true, model }, (event) => {
    if (surface && surface !== surfaceFor(event)) return;
    const ownerId = event.owner_id;

    if (!ownerId) throw new Error("Missing profile");
    const row = amounts(event);
    const previous = groups.get(ownerId);

    if (previous) {
      row.input += previous.input;
      row.output += previous.output;
      row.calls += previous.calls;
      row.costMicros = count.parse(row.costMicros + previous.costMicros);
    }
    groups.set(ownerId, { ownerId, ...row });
  });

  if (!complete) throw new Error("Usage migration required for this range");
  const ranked = Array.from(groups.values()).sort(
    (a, b) => b.costMicros - a.costMicros || a.ownerId.localeCompare(b.ownerId)
  );

  return {
    profiles: ranked.slice(offset, offset + PROFILE_PAGE_SIZE),
    hasMore: ranked.length > offset + PROFILE_PAGE_SIZE,
  };
}
