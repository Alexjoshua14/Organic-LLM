import "server-only";

/**
 * Memory operations — single public server API for memory.
 *
 * Contract:
 * - Operations: only public server API; identity from auth or pre-resolved userId;
 *   all rate limits applied here; no client-supplied identity (except memoryId for
 *   delete, validated against ownership). Results are validated with lib/schemas/memory.
 * - Store: server-only; no auth; no rate limits; only operations (and tests) should
 *   call store. See lib/memory/README.md for full contract.
 */

import type { UIMessage } from "ai";
import type { Message } from "mem0ai/oss";

import { SearchMemoryOptions, SearchResult } from "mem0ai/oss";
import { auth } from "@clerk/nextjs/server";

import {
  searchMemories as storeSearchMemories,
  getAllMemories as storeGetAllMemories,
  getMemoryById as storeGetMemoryById,
  getArchiveTarget as storeGetArchiveTarget,
  archiveMemory as storeArchiveMemory,
  archiveAllMemories as storeArchiveAllMemories,
  addLatestMessagesToMemory as storeAddLatestMessagesToMemory,
  addMemory as storeAddMemory,
} from "./store";
import { inferMemoryQualitySource, recordIngestEventsForResults } from "./quality-events";

import { confirmWrite, pendingReceipt, type WriteReceipt } from "@/lib/llm/write-receipts";
import { publicMemoryFailure } from "@/lib/memory/memory-store-failure";
import { isRedactPIIInMemoryEnabled, redactPII } from "@/lib/pii/redact";
import {
  MemoryItem,
  SearchResult as SearchResultSchema,
  type SearchResultType,
} from "@/lib/schemas/memory";
import { Result } from "@/types";
import { getSupabaseUserId } from "@/data/supabase/profiles";
import {
  checkMemorySearchLimit,
  checkMemoryListLimit,
  checkMemoryDeleteLimit,
  checkMemoryWipeLimit,
  checkMemoryAddLimit,
} from "@/lib/rate-limit/memory";

/**
 * Resolves the current request's user to the Mem0 user key (Supabase user id).
 * Use this in server-only entry points that operate on the "current user's" memories.
 */
/**
 * Validates store output against the app memory schema. On failure returns
 * a generic error so malformed data does not cross the boundary.
 */
function validateSearchResult(result: SearchResult): Result<SearchResultType, string> {
  const parsed = SearchResultSchema.safeParse(result);

  if (!parsed.success) {
    return { data: null, error: "Invalid memory response" };
  }

  return { data: parsed.data, error: null };
}

async function getCurrentUserMem0UserId(): Promise<Result<string, string>> {
  const { userId: clerkUserId } = await auth();

  if (!clerkUserId) {
    return { data: null, error: "Not signed in" };
  }
  const sbResult = await getSupabaseUserId(clerkUserId);

  if (sbResult.error || sbResult.data === null) {
    return { data: null, error: "User profile not found" };
  }

  return { data: sbResult.data, error: null };
}

/**
 * Server-internal memory search for a pre-resolved user id. Applies rate limit
 * and query validation. Use from chat-store, llm-tool-kit, or other server
 * code that has already resolved userId (e.g. via getSupabaseUserId). Callers
 * must not pass client-supplied userId.
 *
 * @remarks Hits Upstash (rate limit) then Mem0 (network). For cached reads prefer
 * `searchMemoriesWithL1Cache` in `@/lib/memory/memory-search-cache`.
 */
export async function searchMemoriesForUser(
  userId: string,
  query: string,
  options?: SearchMemoryOptions
): Promise<Result<SearchResultType, string>> {
  try {
    if (!userId) {
      return { data: null, error: "User ID is required" };
    }

    if (typeof query !== "string" || query.length > 2000) {
      return { data: null, error: "Invalid or too long query" };
    }

    if (!query.trim()) {
      return { data: { results: [], relations: [] }, error: null };
    }

    const limitResult = await checkMemorySearchLimit(userId);

    if (!limitResult.success) {
      return { data: null, error: limitResult.error ?? "Too many requests" };
    }

    const result = await storeSearchMemories(query, userId, options);

    return validateSearchResult(result);
  } catch (error) {
    return {
      data: null,
      error: publicMemoryFailure(error),
    };
  }
}

/**
 * Server-internal add messages to memory for a pre-resolved user id. Applies
 * rate limit. Use from chat route, Aion handler, or other server code that
 * has already resolved userId. Callers must not pass client-supplied userId.
 */
export async function addLatestMessagesToMemoryForUser(
  userId: string,
  messages: UIMessage[],
  chatId?: string,
  generation?: number
): Promise<Result<SearchResultType, string>> {
  try {
    if (!userId) {
      return { data: null, error: "User ID is required" };
    }

    const limitResult = await checkMemoryAddLimit(userId);

    if (!limitResult.success) {
      return { data: null, error: limitResult.error ?? "Too many memory add requests" };
    }

    const result = await storeAddLatestMessagesToMemory(messages, userId, chatId, generation);
    const validated = validateSearchResult(result);

    if (validated.data?.results?.length) {
      await recordIngestEventsForResults({
        userId,
        source: "auto_ingest",
        results: validated.data.results,
        // Quality-event metadata allowlist is numeric/boolean only (no chatId).
        metadata: { infer: true },
      });
    }

    return validated;
  } catch (error) {
    return {
      data: null,
      error: publicMemoryFailure(error),
    };
  }
}

const MAX_EXPLICIT_MEMORY_MESSAGE_CHARS = 12_000;

// Keep this private to the rate-limited write. A caller cannot supply an arbitrary read-back id.
async function confirmVerbatimMemory(
  userId: string,
  id: string | undefined,
  text: string
): Promise<WriteReceipt> {
  if (!id?.trim()) return pendingReceipt("memory", null, "missing");

  const expected = isRedactPIIInMemoryEnabled() ? redactPII(text) : text;

  return confirmWrite({
    store: "memory",
    id,
    read: async () => {
      const row = await storeGetMemoryById(id, userId);

      // Mem0 promotes payload.userId to the top level at runtime. Its MemoryItem type and
      // our parsed schema omit it. Never fall back to metadata or distinguish a foreign id.
      if (!row || row.id !== id || !("userId" in row) || row.userId !== userId) return null;

      return MemoryItem.parse(row);
    },
    mismatched: (row) => (row.memory === expected ? [] : ["text"]),
    timestamp: (row) => row.createdAt,
  });
}

/**
 * Server-internal explicit Mem0 add for a pre-resolved user id (Delphi commits, future callers).
 * Applies the same add rate limit as transcript ingest. `metadata.source` must be a non-empty string.
 */
export async function addMemoryForUser(
  userId: string,
  params: {
    messages: Message[];
    metadata: Record<string, unknown>;
    infer?: boolean;
    /** Check a single infer-off write against its stored, possibly redacted text. */
    verifyVerbatim?: boolean;
    generation?: number;
    sourceMessageId?: string;
    sourceCallId?: string;
  }
): Promise<Result<SearchResultType, string> & { receipt?: WriteReceipt }> {
  try {
    if (!userId) {
      return { data: null, error: "User ID is required" };
    }

    const source = params.metadata.source;

    if (typeof source !== "string" || source.trim() === "") {
      return { data: null, error: "metadata.source is required" };
    }

    if (!Array.isArray(params.messages) || params.messages.length === 0) {
      return { data: null, error: "At least one message is required" };
    }

    if (params.verifyVerbatim && (params.infer !== false || params.messages.length !== 1)) {
      return { data: null, error: "Verification requires one verbatim message" };
    }

    for (const m of params.messages) {
      if (typeof m.content !== "string") {
        return { data: null, error: "Only text message content is supported" };
      }
      if (m.content.length > MAX_EXPLICIT_MEMORY_MESSAGE_CHARS) {
        return { data: null, error: "Message content exceeds maximum length" };
      }
    }

    const limitResult = await checkMemoryAddLimit(userId);

    if (!limitResult.success) {
      return { data: null, error: limitResult.error ?? "Too many memory add requests" };
    }

    const result = await storeAddMemory(params.messages, userId, {
      metadata: params.metadata,
      infer: params.infer,
      generation: params.generation,
      sourceMessageId: params.sourceMessageId,
      sourceCallId: params.sourceCallId,
    });
    const validated = validateSearchResult(result);

    if (params.verifyVerbatim && !validated.data) {
      return { data: null, error: null, receipt: pendingReceipt("memory", null) };
    }

    if (validated.data?.results?.length) {
      await recordIngestEventsForResults({
        userId,
        source: inferMemoryQualitySource(params.metadata),
        results: validated.data.results,
        metadata: {
          infer: params.infer ?? true,
        },
      });
    }

    if (params.verifyVerbatim) {
      const receipt = await confirmVerbatimMemory(
        userId,
        validated.data?.results[0]?.id,
        params.messages[0].content as string
      );

      return { ...validated, receipt };
    }

    return validated;
  } catch (error) {
    return {
      data: null,
      error: publicMemoryFailure(error),
    };
  }
}

/**
 * Server-only memory search for the current user. Uses Clerk auth and Supabase
 * profile to resolve the Mem0 user key before searching.
 */
export async function searchMemoriesServer(
  query: string,
  options?: SearchMemoryOptions
): Promise<Result<SearchResultType, string>> {
  try {
    const userIdResult = await getCurrentUserMem0UserId();

    if (userIdResult.error || userIdResult.data === null) {
      return { data: null, error: userIdResult.error ?? "Not signed in" };
    }

    const limitResult = await checkMemorySearchLimit(userIdResult.data);

    if (!limitResult.success) {
      return { data: null, error: limitResult.error ?? "Too many requests" };
    }

    if (typeof query !== "string" || query.length > 2000) {
      return { data: null, error: "Invalid or too long query" };
    }

    const result = await storeSearchMemories(query, userIdResult.data, options);

    return validateSearchResult(result);
  } catch (error) {
    return {
      data: null,
      error: publicMemoryFailure(error),
    };
  }
}

/**
 * Fetches all persisted memories for the current user (for Memory Lens UI).
 * Uses Clerk auth + Supabase profile to resolve user id for Mem0.
 */
export async function getCurrentUserMemories(): Promise<Result<SearchResultType, string>> {
  try {
    const userIdResult = await getCurrentUserMem0UserId();

    if (userIdResult.error || userIdResult.data === null) {
      return { data: null, error: userIdResult.error ?? "Not signed in" };
    }

    const limitResult = await checkMemoryListLimit(userIdResult.data);

    if (!limitResult.success) {
      return { data: null, error: limitResult.error ?? "Too many requests" };
    }

    const result = await storeGetAllMemories(userIdResult.data);

    return validateSearchResult(result);
  } catch (error) {
    return {
      data: null,
      error: publicMemoryFailure(error),
    };
  }
}

/**
 * Full memory list for a server-resolved Supabase user id (Mem0 key).
 * Applies the memory *list* rate limit. Use from tools / routes that already
 * authenticated the user; do not pass a client-supplied userId.
 */
export async function getMemoriesForUser(
  userId: string
): Promise<Result<SearchResultType, string>> {
  try {
    if (!userId) {
      return { data: null, error: "User ID is required" };
    }

    const limitResult = await checkMemoryListLimit(userId);

    if (!limitResult.success) {
      return { data: null, error: limitResult.error ?? "Too many requests" };
    }

    const result = await storeGetAllMemories(userId);

    return validateSearchResult(result);
  } catch (error) {
    return {
      data: null,
      error: publicMemoryFailure(error),
    };
  }
}

/**
 * Full memory list for a server-resolved Supabase user id (Mem0 key).
 * For API routes that already authenticated the user; skips memory list rate limit
 * (caller should apply its own limits, e.g. LLM message limit).
 */
export async function getMemoriesOwnershipSnapshotForUser(
  supabaseUserId: string
): Promise<Result<SearchResultType, string>> {
  try {
    if (!supabaseUserId) {
      return { data: null, error: "User ID is required" };
    }

    const result = await storeGetAllMemories(supabaseUserId);

    return validateSearchResult(result);
  } catch (error) {
    return {
      data: null,
      error: publicMemoryFailure(error),
    };
  }
}

/**
 * Fetches up to N memories for the current user matching a semantic search query.
 * Uses Clerk auth + Supabase profile; useful for curated lens views (e.g. sandbox demo).
 */
export async function getCurrentUserMemoriesBySearch(
  query: string,
  limit: number = 5
): Promise<Result<SearchResultType, string>> {
  try {
    const userIdResult = await getCurrentUserMem0UserId();

    if (userIdResult.error || userIdResult.data === null) {
      return { data: null, error: userIdResult.error ?? "Not signed in" };
    }

    const limitResult = await checkMemorySearchLimit(userIdResult.data);

    if (!limitResult.success) {
      return { data: null, error: limitResult.error ?? "Too many requests" };
    }

    if (typeof query !== "string" || query.length > 2000) {
      return { data: null, error: "Invalid or too long query" };
    }
    const clampedLimit = Math.min(100, Math.max(1, Math.floor(Number(limit) || 5)));

    const result = await storeSearchMemories(query, userIdResult.data, {
      limit: clampedLimit,
    });

    return validateSearchResult(result);
  } catch (error) {
    return {
      data: null,
      error: publicMemoryFailure(error),
    };
  }
}

/** Compatibility name for older cards and Delphi Undo. Erasure requires the confirmed lifecycle API. */
export async function deleteMemoryForCurrentUser(
  memoryId: string,
  revision?: number
): Promise<Result<boolean, string>> {
  const owner = await getCurrentUserMem0UserId();

  if (!owner.data) return { data: null, error: owner.error ?? "Not signed in" };

  return archiveMemoryForUser(owner.data, memoryId, revision);
}

export async function archiveMemoryForUser(
  owner: string,
  memoryId: string,
  expectedRevision?: number,
  dmzEntryId?: string
): Promise<Result<boolean, string>> {
  try {
    const limit = await checkMemoryDeleteLimit(owner);

    if (!limit.success) return { data: null, error: limit.error ?? "Too many requests" };
    const id = typeof memoryId === "string" ? memoryId.trim() : "";

    if (!id || id.length > 256) return { data: null, error: "Invalid memory ID" };
    const row = await storeGetArchiveTarget(id, owner);

    if (!row || row.id !== id || row.userId !== owner)
      return { data: null, error: "Memory not found" };

    const { revision } = row;

    if (
      !Number.isSafeInteger(revision) ||
      revision < 0 ||
      (expectedRevision !== undefined && expectedRevision !== revision) ||
      (dmzEntryId !== undefined && (!dmzEntryId || row.dmzEntryId !== dmzEntryId))
    )
      return { data: null, error: "Memory changed. Refresh and try again." };

    return {
      data: await storeArchiveMemory(id, owner, revision),
      error: null,
    };
  } catch (error) {
    return { data: null, error: publicMemoryFailure(error) };
  }
}

/** Compatibility for old internal bulk callers. This action archives and never purges. */
export async function wipeMemoryForCurrentUser(): Promise<Result<boolean, string>> {
  try {
    const userIdResult = await getCurrentUserMem0UserId();

    if (userIdResult.error || userIdResult.data === null) {
      return { data: null, error: userIdResult.error ?? "Not signed in" };
    }

    const limitResult = await checkMemoryWipeLimit(userIdResult.data);

    if (!limitResult.success) {
      return { data: null, error: limitResult.error ?? "Too many requests" };
    }

    const ok = await storeArchiveAllMemories(userIdResult.data);

    return { data: ok, error: null };
  } catch (error) {
    return {
      data: null,
      error: publicMemoryFailure(error),
    };
  }
}
