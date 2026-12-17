import "server-only";

import { createLogger } from "@/lib/logger";
import { supabaseServer } from "@/lib/supabase/server";

const logger = createLogger("lib/chat/arcadia-compaction-lock.ts");

// Longer than the 300s chat/queue requests as well as the 60s Settings and compact routes.
// The database trigger refreshes the timestamp on every update, including a stale takeover.
const LEASE_MS = 10 * 60 * 1_000;
const CLAIM_FIELDS = "updated_at, summary_text, last_summarized_message_id";

export type ArcadiaCompactionLease = {
  ok: true;
  chatId: string;
  encryptedSummary: string;
  lastSummarizedMessageId: string | null;
  save: (value: {
    summary_text: string;
    summary_tokens: number;
    last_summarized_message_id?: string;
    last_summarized_at: string;
  }) => Promise<boolean>;
  release: () => Promise<void>;
};

export type ArcadiaCompactionClaim =
  | ArcadiaCompactionLease
  | { ok: false; reason: "busy" | "unavailable" };

const busy = { ok: false, reason: "busy" } as const;
const unavailable = { ok: false, reason: "unavailable" } as const;

/**
 * Serialize Arcadia summary writers before any of them can spend money.
 * thread_id is unique. Compare exact database timestamps, including sub-millisecond
 * precision, so a late worker cannot save over or release a replacement lease.
 */
export async function claimArcadiaCompaction(chatId: string): Promise<ArcadiaCompactionClaim> {
  try {
    const sb = await supabaseServer();
    const summaries = () => sb.from("thread_summaries");
    const { data: before, error: readError } = await summaries()
      .select("status, updated_at")
      .eq("thread_id", chatId)
      .maybeSingle();

    if (readError) return unavailable;
    if (before) {
      const age = Date.now() - Date.parse(before.updated_at);

      if (!Number.isFinite(age)) return unavailable;
      if (before.status === "running" && age < LEASE_MS) return busy;
    }

    const { data: row, error } = before
      ? await summaries()
          .update({ status: "running" })
          .eq("thread_id", chatId)
          .eq("status", before.status)
          .eq("updated_at", before.updated_at)
          .select(CLAIM_FIELDS)
          .maybeSingle()
      : await summaries()
          .insert({ thread_id: chatId, summary_text: "", summary_tokens: 0, status: "running" })
          .select(CLAIM_FIELDS)
          .maybeSingle();

    if (error) return !before && error.code === "23505" ? busy : unavailable;
    if (!row) return busy;
    if (!row.updated_at || row.updated_at === before?.updated_at) return unavailable;

    let stamp = row.updated_at;
    let released = false;
    let saved = false;
    const guardedUpdate = (
      patch: Parameters<ArcadiaCompactionLease["save"]>[0] | { status: "idle" | "dirty" }
    ) =>
      summaries()
        .update(patch)
        .eq("thread_id", chatId)
        .eq("status", "running")
        .eq("updated_at", stamp);

    return {
      ok: true,
      chatId,
      encryptedSummary: row.summary_text,
      lastSummarizedMessageId: row.last_summarized_message_id,
      async save(value) {
        if (released || saved) return false;

        const result = await guardedUpdate(value).select("updated_at").maybeSingle();

        if (result.error || !result.data?.updated_at) return false;

        stamp = result.data.updated_at;
        saved = true;

        return true;
      },
      async release() {
        if (released) return;
        released = true;

        try {
          const status = !saved && before?.status === "dirty" ? "dirty" : "idle";
          const result = await guardedUpdate({ status });

          if (result.error) logger.error("release", "Could not release summary lease");
        } catch {
          logger.error("release", "Could not release summary lease");
        }
      },
    };
  } catch {
    logger.error("claimArcadiaCompaction", "Could not acquire summary lease");

    return unavailable;
  }
}
