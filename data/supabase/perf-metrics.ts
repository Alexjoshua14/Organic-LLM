import "server-only";

import type { PerfEvent } from "@/lib/perf/events";

import { supabaseAdmin } from "@/lib/supabase/supabase-admin";
import { createLogger } from "@/lib/logger";

/**
 * Server-only access to the anonymous metrics tables and the consent record (see
 * docs/migrations/perf_metrics.sql). Uses the service role because both tables have row level
 * security on with no policies: no browser, and no signed-in user, can read or write them
 * directly. Callers must have already authenticated and authorized the request.
 */

const logger = createLogger("data/supabase/perf-metrics.ts");

/** `unavailable` = the migration is not applied or the read failed; treated as "do not collect". */
export type PerfConsentState = "on" | "off" | "unset" | "unavailable";

const CONSENT_CACHE_TTL_MS = 30_000;
const CONSENT_CACHE_MAX = 500;
// Only refusals can be cached safely. Never store an affirmative decision
// locally as a source of permission for future requests.
const refusals = new Map<string, number>();

function rememberRefusal(profileId: string, state: PerfConsentState) {
  refusals.delete(profileId);
  if (state !== "off") return;
  if (refusals.size >= CONSENT_CACHE_MAX) {
    const oldest = refusals.keys().next().value;

    if (oldest !== undefined) refusals.delete(oldest);
  }
  refusals.set(profileId, Date.now() + CONSENT_CACHE_TTL_MS);
}

let warnedMissing = false;
let layoutCapability: { available: boolean; expiresAt: number } | undefined;

/** Schema capability only. No event rows, totals or credentials go to the consent route.
 * A rolling deploy may still have the timing-only table. */
export async function supportsLayoutShift(): Promise<boolean> {
  if (layoutCapability && layoutCapability.expiresAt > Date.now())
    return layoutCapability.available;
  try {
    const { error } = await supabaseAdmin
      .from("perf_events")
      .select("cls", { head: true })
      .limit(0);
    const available = !error;

    layoutCapability = { available, expiresAt: Date.now() + CONSENT_CACHE_TTL_MS };

    return available;
  } catch {
    return false;
  }
}

/** Postgres "undefined table" and PostgREST "not in schema cache": the migration is pending. */
export function isMissingRelation(error: { code?: string } | null): boolean {
  return error?.code === "42P01" || error?.code === "PGRST205";
}

function noteMissingOnce(where: string) {
  if (warnedMissing) return;
  warnedMissing = true;
  logger.warn(where, "perf tables are missing; apply docs/migrations/perf_metrics.sql");
}

export async function readPerfConsent(
  profileId: string,
  allowCachedRefusal = false
): Promise<PerfConsentState> {
  const refusedUntil = refusals.get(profileId) ?? 0;

  // Ingest can drop a batch on a cached refusal. The UI always reads the
  // current row, especially before showing the first-visit notice.
  if (allowCachedRefusal && refusedUntil > Date.now()) return "off";

  const { data, error } = await supabaseAdmin
    .from("perf_metrics_consent")
    .select("enabled")
    .eq("profile_id", profileId)
    .maybeSingle();
  let state: PerfConsentState;

  if (error) {
    if (isMissingRelation(error)) noteMissingOnce("readPerfConsent");
    state = "unavailable";
  } else {
    state = data ? (data.enabled ? "on" : "off") : "unset";
  }

  if (state !== "unavailable") rememberRefusal(profileId, state);

  return state;
}

export async function writePerfConsent(
  profileId: string,
  enabled: boolean,
  initial = false
): Promise<PerfConsentState> {
  const { error } = await supabaseAdmin
    .from("perf_metrics_consent")
    .upsert(
      { profile_id: profileId, enabled, updated_at: new Date().toISOString() },
      { onConflict: "profile_id", ignoreDuplicates: initial }
    );

  if (error) {
    if (isMissingRelation(error)) noteMissingOnce("writePerfConsent");

    return "unavailable";
  }

  // The first-visit notice and a Settings change can race across devices.
  // ON CONFLICT DO NOTHING preserves that choice. Read back the winning row.
  if (initial) return readPerfConsent(profileId);

  const state: PerfConsentState = enabled ? "on" : "off";

  // The new choice applies to the very next batch on this instance.
  rememberRefusal(profileId, state);

  return state;
}

/** Start of the current UTC hour: the only time resolution stored. Set here, never by clients. */
export function currentHourBucket(now: Date = new Date()): string {
  const bucket = new Date(now);

  bucket.setUTCMinutes(0, 0, 0);

  return bucket.toISOString();
}

export async function insertPerfEvents(events: readonly PerfEvent[], hour: string): Promise<void> {
  const rows = events.map((e) => ({
    hour,
    kind: e.kind,
    journey: e.journey,
    phase: e.phase,
    route: e.route,
    trigger: e.trigger,
    device: e.device,
    conn: e.conn,
    build: e.build,
    ...("cls" in e ? { cls: e.cls } : { ms: e.ms }),
  }));
  // Omit the new column altogether on timing-only installations. Supabase
  // expands mixed input to a union of column keys, so never send an unsupported key.
  const layout = rows.some((row) => "cls" in row);
  const supported = !layout || (await supportsLayoutShift());
  const accepted = supported ? rows : rows.filter((row) => "ms" in row);

  if (!accepted.length) return;
  const { error } = await supabaseAdmin.from("perf_events").insert(accepted);

  if (error) {
    if (isMissingRelation(error)) noteMissingOnce("insertPerfEvents");
    else logger.error("insertPerfEvents", "insert failed", error.code ?? "unknown");
  }
}

/** Test seam. */
export function clearPerfConsentCache() {
  refusals.clear();
  layoutCapability = undefined;
  warnedMissing = false;
}
