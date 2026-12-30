/**
 * In-process **L1 cache** for Mem0 semantic search results.
 *
 * **Why:** Repeated or multi-query Arcadia retrieval can hit the same normalized query; this
 * avoids redundant Mem0 round-trips within the TTL window. Payloads are **encrypted** per user
 * using the same helpers as message storage (`memory.cache.semantic_search` field).
 *
 * **Entry point:** {@link searchMemoriesWithL1Cache} — prefer this over calling
 * {@link searchMemoriesForUser} directly when latency matters and validate against the owner sequence on every hit.
 */
import "server-only";

import type { EncryptionContext } from "@/lib/crypto/message-encryption";
import type { Result } from "@/types";

import { createHash } from "crypto";

import { memoryPermit } from "./lifecycle/authority";

import { createLogger } from "@/lib/logger";
import { encryptForStorage, decryptFromStorage } from "@/lib/crypto/message-encryption";
import { SearchResult as SearchResultSchema, type SearchResultType } from "@/lib/schemas/memory";
import { searchMemoriesForUser } from "@/lib/memory/operations";
import { createTtsV2AudioCache } from "@/lib/tts/tts-v2-audio-cache";

const logger = createLogger("lib/memory/memory-search-cache.ts");

/** Synthetic thread id passed into encryption context (not a real chat thread). */
const MEMORY_CACHE_THREAD_ID = "memory-search-l1-cache";

/** LRU-ish cap for cached queries per process. */
const CACHE_MAX_ENTRIES = 96;
/** Stale search results are dropped after this window (milliseconds). */
const CACHE_TTL_MS = 45_000;

const cache = createTtsV2AudioCache(CACHE_MAX_ENTRIES, CACHE_TTL_MS);

function encryptionContextForUser(userId: string): EncryptionContext {
  return {
    userId,
    threadId: MEMORY_CACHE_THREAD_ID,
    fieldName: "memory.cache.semantic_search",
  };
}

/** Collapses whitespace and case so trivial spelling differences still hit cache. */
function normalizeQueryForKey(query: string): string {
  return query.trim().replace(/\s+/g, " ").toLowerCase();
}

/** Stable key: user + sha256(normalized query + limit). */
function buildCacheKey(userId: string, query: string, limit: number, sequence: number): string {
  const normalized = normalizeQueryForKey(query);
  const hash = createHash("sha256").update(`${normalized}:${limit}`).digest("hex").slice(0, 32);

  // The extractor accepts day precision only. Never carry a hit into a new validity window.
  return `${userId}:${sequence}:${new Date().toISOString().slice(0, 10)}:${hash}`;
}

/**
 * Synchronous cache read: decrypt + schema-validate. Returns `null` on miss or corrupt entry.
 */
function tryGetCachedMemorySearch(
  userId: string,
  sequence: number,
  query: string,
  limit: number
): SearchResultType | null {
  if (!userId || !query.trim()) return null;

  const key = buildCacheKey(userId, query, limit, sequence);
  const entry = cache.get(key);

  if (!entry) return null;

  try {
    const plaintext = decryptFromStorage(entry.streamData, encryptionContextForUser(userId));
    const parsed = JSON.parse(plaintext) as unknown;
    const validated = SearchResultSchema.safeParse(parsed);

    if (!validated.success) {
      logger.warn("tryGetCachedMemorySearch", "Invalid cached payload; treating as miss");

      return null;
    }

    return validated.data;
  } catch (e) {
    logger.warn(
      "tryGetCachedMemorySearch",
      `Decrypt/parse failed: ${e instanceof Error ? e.message : String(e)}`
    );

    return null;
  }
}

/** Encrypts a successful Mem0 payload and stores it under {@link buildCacheKey}. */
function setCachedMemorySearch(
  userId: string,
  sequence: number,
  query: string,
  limit: number,
  data: SearchResultType
): void {
  if (!userId || !query.trim()) return;

  try {
    const payload = JSON.stringify({
      results: data.results,
      relations: data.relations ?? [],
    });
    const ciphertext = encryptForStorage(payload, encryptionContextForUser(userId));

    cache.set(buildCacheKey(userId, query, limit, sequence), {
      streamData: ciphertext,
      timestamp: Date.now(),
    });
  } catch (e) {
    logger.warn(
      "setCachedMemorySearch",
      `Encrypt failed (cache skip): ${e instanceof Error ? e.message : String(e)}`
    );
  }
}

/** Timing + hit flag for logs and Arcadia pipeline diagnostics. */
export type MemorySearchWithCacheMetrics = {
  cacheHit: boolean;
  memorySearchMs: number;
};

/**
 * Mem0 search with optional in-process L1 hit (still applies {@link searchMemoriesForUser} rate limits on miss).
 *
 * @param userId - Supabase user id (Mem0 user key).
 * @param query - Raw search string (cache key includes normalized form + limit).
 * @param limit - Mem0 `limit` option; must match across calls for the same cache slot.
 * @returns Validated Mem0 result plus metrics; errors pass through from operations layer.
 */
export async function searchMemoriesWithL1Cache(
  userId: string,
  query: string,
  limit: number,
  deps = { permit: memoryPermit, search: searchMemoriesForUser }
): Promise<{ result: Result<SearchResultType, string>; metrics: MemorySearchWithCacheMetrics }> {
  const t0 = performance.now();
  const unavailable = () => ({
    result: { data: null, error: "Memory is unavailable." },
    metrics: { cacheHit: false, memorySearchMs: performance.now() - t0 },
  });
  const permit = await deps.permit(userId);

  if (!permit) return unavailable();
  const cached = tryGetCachedMemorySearch(userId, permit.sequence, query, limit);

  if (cached) {
    return {
      result: { data: cached, error: null },
      metrics: { cacheHit: true, memorySearchMs: performance.now() - t0 },
    };
  }

  const result = await deps.search(userId, query, { limit });

  if ((await deps.permit(userId))?.sequence !== permit.sequence) return unavailable();

  if (!result.error && result.data) {
    setCachedMemorySearch(userId, permit.sequence, query, limit, result.data);
  }

  return {
    result,
    metrics: { cacheHit: false, memorySearchMs: performance.now() - t0 },
  };
}
