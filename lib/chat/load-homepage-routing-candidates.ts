import "server-only";

import type { RabbitHoleMemoryAccess } from "@/lib/rabbit-holes/memory-access";

import { auth } from "@clerk/nextjs/server";

import { getChats } from "@/lib/chat/chat-store";
import {
  type HomepageRouteCandidate,
  type RabbitHoleRoutingSource,
  type ThreadListRow,
  buildHomepageRoutingCandidatesFromParts,
} from "@/lib/chat/thread-routing-candidates";
import { memoryPermit, memoryStillCurrent } from "@/lib/memory/lifecycle/authority";
import { eligibleRabbitHoleRoutes } from "@/lib/rabbit-holes/memory-access";
import { getConversationSummary } from "@/data/supabase/chat";
import { getAllSessions } from "@/data/supabase/rabbitholes";
import { getSupabaseUserId } from "@/data/supabase/profiles";
import { listStrataPagesWithRoutingExcerpts, type StrataRoutingRow } from "@/data/supabase/strata";
import { createLogger } from "@/lib/logger";
import { Result } from "@/types";

const logger = createLogger("lib/chat/load-homepage-routing-candidates.ts");

const MAX_THREAD_FETCH = 40;

/** Strata routing rows: capped and sorted by `updated_at` in {@link listStrataPagesWithRoutingExcerpts}. */

/**
 * Loads thread rows with summaries plus optional rabbit-hole sessions when coalescence is on.
 * Only an explicit launcher request may browse historical Rabbit Hole metadata.
 * The memory snapshot stays server-side for the classifier dispatch check.
 */
export async function loadHomepageRoutingCandidates(
  coalescenceMode: boolean,
  deps?: {
    purpose?: "launcher";
    getChatsImpl?: typeof getChats;
    getConversationSummaryImpl?: typeof getConversationSummary;
    getAllSessionsImpl?: typeof getAllSessions;
  }
): Promise<Result<HomepageRouteCandidate[]> & { memory?: RabbitHoleMemoryAccess | null }> {
  const getChatsFn = deps?.getChatsImpl ?? getChats;
  const getSummaryFn = deps?.getConversationSummaryImpl ?? getConversationSummary;
  const getSessionsFn = deps?.getAllSessionsImpl ?? getAllSessions;

  const threadsRes = await getChatsFn();

  if (threadsRes.error || !threadsRes.data) {
    return {
      data: null,
      error: threadsRes.error ?? new Error("Failed to load chats"),
    };
  }

  const rows = (threadsRes.data as ThreadListRow[]).slice(0, MAX_THREAD_FETCH);

  const launcher = deps?.purpose === "launcher";
  let memory: RabbitHoleMemoryAccess | null = null;
  let strataRoutingRows: StrataRoutingRow[] = [];

  try {
    const { userId } = await auth();

    if (userId) {
      const ownerRes = await getSupabaseUserId(userId);

      if (!ownerRes.error && ownerRes.data) {
        if (!launcher) {
          const fence = await memoryPermit(ownerRes.data);

          if (fence) memory = { ownerId: ownerRes.data, fence };
        }
        strataRoutingRows = await listStrataPagesWithRoutingExcerpts(ownerRes.data);
      }
    }
  } catch (err) {
    logger.error(
      "loadHomepageRoutingCandidates",
      `Strata routing candidates skipped: ${err instanceof Error ? err.message : String(err)}`
    );
    strataRoutingRows = [];
  }

  const summaryByThreadId = new Map<string, string | null>();

  if (launcher || memory)
    await Promise.all(
      rows.map(async (row) => {
        const summaryRes = await getSummaryFn(row.id);

        if (summaryRes.error || summaryRes.data == null) {
          summaryByThreadId.set(row.id, null);
        } else {
          summaryByThreadId.set(row.id, summaryRes.data);
        }
      })
    );

  let rabbitHoleSources: RabbitHoleRoutingSource[] = [];

  if (coalescenceMode && (launcher || memory)) {
    const sessionsRes = await getSessionsFn();

    if (sessionsRes.error) {
      logger.error(
        "loadHomepageRoutingCandidates",
        `Rabbit hole sessions fetch failed: ${sessionsRes.error.message}`
      );
    } else {
      const sessions = sessionsRes.data ?? [];

      rabbitHoleSources = launcher ? sessions : await eligibleRabbitHoleRoutes(memory, sessions);
    }
  }

  if (memory && !(await memoryStillCurrent(memory.ownerId, memory.fence))) {
    memory = null;
    summaryByThreadId.clear();
    rabbitHoleSources = [];
  }

  return {
    memory,
    data: buildHomepageRoutingCandidatesFromParts({
      // A drawer thread can otherwise reintroduce an old title as a second
      // candidate for the same session, outside the checked browse projection.
      threads:
        launcher || memory?.fence.generation === 0
          ? rows
          : rows.filter((row) => row.feature !== "rabbit_hole"),
      summaryByThreadId,
      coalescenceMode,
      rabbitHoleSources,
      strataRoutingRows,
    }),
    error: null,
  };
}
