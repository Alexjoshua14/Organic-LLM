import "server-only";

import type { ContextSources } from "@/lib/llm/subagents/orchestrator/context-sources";

import { createContextSources } from "@/lib/llm/subagents/orchestrator/context-sources";

/**
 * Real loaders for {@link createContextSources}. Rabbit holes and Strata read through the signed-in
 * user's client (row-level security) with an explicit owner check on top, so a background turn with
 * no session finds nothing rather than reading as an admin. Imports are lazy to keep the worker and
 * queue paths light.
 */
export function createDefaultContextSources(ownerId: string): ContextSources {
  return createContextSources(ownerId, {
    searchMemories: async (query, limit) => {
      const { searchMemoriesWithL1Cache } = await import("@/lib/memory/memory-search-cache");
      const run = await searchMemoriesWithL1Cache(ownerId, query, limit);

      return run.result.error
        ? { ok: false, error: run.result.error }
        : { ok: true, results: run.result.data?.results ?? [] };
    },
    listMemories: async () => {
      const { getMemoriesForUser } = await import("@/lib/memory/operations");
      const all = await getMemoriesForUser(ownerId);

      return all.error !== null
        ? { ok: false, error: all.error }
        : { ok: true, results: all.data?.results ?? [] };
    },
    rabbitHoles: async () =>
      (await import("@/lib/llm/rabbit-hole-toolset/default-deps")).defaultRabbitHoleToolsetDeps,
    listStrataPages: async () => {
      const { listStrataPages } = await import("@/data/supabase/strata");

      return listStrataPages({ ownerId });
    },
    getStrataPage: async (pageId) => {
      const { getStrataPageById } = await import("@/data/supabase/strata");

      return getStrataPageById(pageId);
    },
  });
}
