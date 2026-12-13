import { createLogger } from "@/lib/logger";
import { supabaseServer } from "@/lib/supabase/server";

const logger = createLogger("lib/chat/arcadia-compaction-lock.ts");

/** In-process lock so overlapping route/after() calls on one instance don't double-condense. */
const compactingThreads = new Set<string>();

export type ArcadiaCompactionClaim =
  | { ok: true; release: () => Promise<void> }
  | { ok: false; reason: "busy" };

/**
 * Claim the thread for condensation using `thread_summaries.status` (`running`) plus an
 * in-process set. Existing column — no new store.
 */
export async function claimArcadiaCompaction(chatId: string): Promise<ArcadiaCompactionClaim> {
  if (compactingThreads.has(chatId)) {
    return { ok: false, reason: "busy" };
  }

  compactingThreads.add(chatId);

  try {
    const sb = await supabaseServer();
    const { data: existing, error: readError } = await sb
      .from("thread_summaries")
      .select("status")
      .eq("thread_id", chatId)
      .maybeSingle();

    if (readError) {
      logger.error("claimArcadiaCompaction", "Failed to read summary status", {
        chatId,
        error: readError.message,
      });
      // Fail open to in-process only so a read blip does not block compact forever.
    } else if (existing?.status === "running") {
      compactingThreads.delete(chatId);

      return { ok: false, reason: "busy" };
    } else if (existing) {
      const { data: claimed, error: updateError } = await sb
        .from("thread_summaries")
        .update({ status: "running" })
        .eq("thread_id", chatId)
        .neq("status", "running")
        .select("thread_id");

      if (updateError) {
        compactingThreads.delete(chatId);
        logger.error("claimArcadiaCompaction", "Failed to mark summary running", {
          chatId,
          error: updateError.message,
        });

        return { ok: false, reason: "busy" };
      }

      if (!claimed?.length) {
        compactingThreads.delete(chatId);

        return { ok: false, reason: "busy" };
      }
    }
  } catch (error) {
    logger.error("claimArcadiaCompaction", "Summary status claim failed; using in-process lock", {
      chatId,
      error: error instanceof Error ? error.message : String(error),
    });
  }

  let released = false;

  return {
    ok: true,
    release: async () => {
      if (released) return;
      released = true;
      compactingThreads.delete(chatId);

      try {
        const client = await supabaseServer();
        const { error } = await client
          .from("thread_summaries")
          .update({ status: "idle" })
          .eq("thread_id", chatId)
          .eq("status", "running");

        if (error) {
          logger.error("claimArcadiaCompaction", "Failed to clear running summary status", {
            chatId,
            error: error.message,
          });
        }
      } catch (error) {
        logger.error("claimArcadiaCompaction", "Failed to clear running summary status", {
          chatId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    },
  };
}
