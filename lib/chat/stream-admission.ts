import "server-only";

import { randomUUID } from "crypto";

import { supabaseAdmin } from "@/lib/supabase/supabase-admin";
import { createLogger } from "@/lib/logger";
import { SUBAGENT_RUN_MAX_DURATION_MS } from "@/lib/llm/subagents/threads/status";

const logger = createLogger("lib/chat/stream-admission.ts");

type AdmissionClient = Pick<typeof supabaseAdmin, "rpc" | "from">;

export type StreamAdmissionDenial = "busy" | "capacity" | "not_found";

/**
 * Policy lives in SQL (`docs/migrations/chat_stream_subagent_allotment.sql`): at most 5 active
 * threads per owner, and at most 5 subagents per active orchestrator thread.
 */
async function acquireLease(
  client: AdmissionClient,
  fn: "acquire_chat_stream_lease" | "acquire_subagent_stream_lease",
  args: Record<string, string>,
  lease: { ownerId: string; threadId: string; token: string }
) {
  const { data, error } = await client.rpc(fn, args);

  if (error) throw new Error("Stream admission unavailable");
  if (data !== "acquired") {
    if (data !== "busy" && data !== "capacity" && data !== "not_found") {
      throw new Error("Unexpected stream admission result");
    }

    return { ok: false as const, reason: data as StreamAdmissionDenial };
  }

  return {
    ok: true as const,
    async release() {
      try {
        const { error: releaseError } = await client
          .from("chat_stream_leases")
          .delete()
          .eq("owner_id", lease.ownerId)
          .eq("thread_id", lease.threadId)
          .eq("token", lease.token);

        if (releaseError) throw releaseError;
      } catch {
        // Expiry recovers failed cleanup; never remove another holder's lease.
        logger.error("release", "Stream lease cleanup failed", { token: lease.token });
      }
    },
  };
}

/** Whether a turn on `threadId` holds an unexpired lease, so may still be producing. */
export async function hasLiveStreamLease(
  threadId: string,
  client: Pick<AdmissionClient, "from"> = supabaseAdmin
): Promise<boolean> {
  const { data, error } = await client
    .from("chat_stream_leases")
    .select("thread_id")
    .eq("thread_id", threadId)
    .gt("expires_at", new Date().toISOString())
    .limit(1);

  if (error) throw new Error("Stream lease unavailable");

  return (data?.length ?? 0) > 0;
}

// Matches acquire_subagent_stream_lease in chat_stream_subagent_allotment.sql.
const SUBAGENT_LEASE_TTL_MS = 10 * 60_000;

/**
 * Drops the lease of a subagent run known to be dead. A killed run cannot release its own, and the
 * lease outlives the run's time limit, so a resumed run would otherwise wait for it to expire.
 */
export async function releaseDeadSubagentLease(
  args: { ownerId: string; threadId: string },
  client: Pick<AdmissionClient, "from"> = supabaseAdmin
): Promise<void> {
  const { error } = await client
    .from("chat_stream_leases")
    .delete()
    .eq("owner_id", args.ownerId)
    .eq("thread_id", args.threadId)
    .eq("kind", "subagent")
    // A new dispatch may have taken the slot since the queue was read.
    .lte(
      "expires_at",
      new Date(Date.now() + SUBAGENT_LEASE_TTL_MS - SUBAGENT_RUN_MAX_DURATION_MS).toISOString()
    );

  if (error) throw new Error("Stream lease unavailable");
}

export type StreamAdmission = Awaited<ReturnType<typeof acquireLease>>;

/** A chat turn (live or queued) on `threadId`. `client` is injectable for tests. */
export async function acquireChatStreamLease(
  ownerId: string,
  threadId: string,
  client: AdmissionClient = supabaseAdmin
): Promise<StreamAdmission> {
  const token = randomUUID();

  return acquireLease(
    client,
    "acquire_chat_stream_lease",
    { p_owner_id: ownerId, p_thread_id: threadId, p_token: token },
    { ownerId, threadId, token }
  );
}

/**
 * A subagent worker turn on `threadId`, counted against its orchestrator `parentThreadId` rather
 * than the owner's chat slots. The orchestrator stays active while any worker holds a lease.
 */
export async function acquireSubagentStreamLease(
  ownerId: string,
  parentThreadId: string,
  threadId: string,
  client: AdmissionClient = supabaseAdmin
): Promise<StreamAdmission> {
  const token = randomUUID();

  return acquireLease(
    client,
    "acquire_subagent_stream_lease",
    {
      p_owner_id: ownerId,
      p_parent_thread_id: parentThreadId,
      p_thread_id: threadId,
      p_token: token,
    },
    { ownerId, threadId, token }
  );
}
