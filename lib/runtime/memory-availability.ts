import "server-only";

import type { MemoryAvailability } from "@/lib/runtime/snapshot";

/**
 * Cached memory reachability for the runtime snapshot (COA-431).
 * Reads are sync and cheap; a stale/missing cache returns `unknown` and kicks a background probe
 * (at most once a minute) so the turn never waits on Qdrant.
 */

export type { MemoryAvailability };

export const MEMORY_AVAILABILITY_TTL_MS = 60_000;

type CacheEntry = { status: MemoryAvailability; at: number };

let cache: CacheEntry | null = null;
let refreshInFlight: Promise<void> | null = null;

/** Test seam: replace the Qdrant health check. */
let probeImpl: (() => Promise<MemoryAvailability>) | null = null;

export function setMemoryAvailabilityProbeForTests(
  probe: (() => Promise<MemoryAvailability>) | null
): void {
  probeImpl = probe;
}

export function resetMemoryAvailabilityCacheForTests(): void {
  cache = null;
  refreshInFlight = null;
}

export function seedMemoryAvailabilityCacheForTests(
  status: MemoryAvailability,
  at: number = Date.now()
): void {
  cache = { status, at };
}

async function defaultProbe(): Promise<MemoryAvailability> {
  try {
    const { checkMemoryQdrant } = await import("@/lib/health/checks/memory-qdrant");
    const result = await checkMemoryQdrant(false);

    if (result.status === "ok") return "available";
    if (result.status === "degraded" || result.status === "down") return "unavailable";

    return "unknown";
  } catch {
    return "unavailable";
  }
}

/** A completed recall exercises both the embedder and the store. Never cache account data. */
export function recordMemorySearchAvailability(status: "available" | "unavailable"): void {
  cache = { status, at: Date.now() };
}

async function runProbe(): Promise<void> {
  const previous = cache;

  // A health probe started before a real search must not overwrite newer evidence.
  try {
    const status = await (probeImpl ?? defaultProbe)();

    if (cache === previous) cache = { status, at: Date.now() };
  } catch {
    if (cache === previous) recordMemorySearchAvailability("unavailable");
  }
}

function scheduleRefresh(): void {
  if (refreshInFlight) return;
  refreshInFlight = runProbe().finally(() => {
    refreshInFlight = null;
  });
}

/**
 * Sync read of the last known memory reachability. Triggers a background refresh when the
 * cache is missing or older than one minute. Never blocks the turn.
 */
export function getMemoryAvailabilityCached(now: number = Date.now()): MemoryAvailability {
  if (!cache || now - cache.at >= MEMORY_AVAILABILITY_TTL_MS) {
    scheduleRefresh();
  }

  return cache?.status ?? "unknown";
}

/** Await the in-flight refresh (tests / warm-up). */
export async function flushMemoryAvailabilityRefreshForTests(): Promise<void> {
  if (refreshInFlight) await refreshInFlight;
}
