import "server-only";

import type { ThreadMetricsRow } from "@/lib/thread-metrics/export";

import { convertMessageToUIMessage } from "@/lib/chat/message-transform";
import { decryptFromStorage } from "@/lib/crypto/message-encryption";
import { type Message } from "@/lib/schemas/chat";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

/** PostgREST returns at most 1,000 rows a request; smaller pages keep long threads' JSON bounded. */
const PAGE_SIZE = 200;
const MAX_MESSAGES = 20_000;

function readMessage(row: Message, ownerId: string) {
  try {
    const stored = typeof row.content === "string" ? row.content : JSON.stringify(row.content);

    return convertMessageToUIMessage({
      ...row,
      content: decryptFromStorage(stored, {
        userId: ownerId,
        threadId: row.thread_id,
        fieldName: "messages.content",
      }),
    });
  } catch {
    // One unreadable row is reported as such; it must not lose the rest of the thread.
    return null;
  }
}

/** Every message of a thread, oldest first, or null when `ownerId` doesn't own it. */
export async function readThreadForMetrics(
  threadId: string,
  ownerId: string
): Promise<ThreadMetricsRow[] | null> {
  const { data: thread, error } = await supabaseAdmin
    .from("threads")
    .select("id")
    .eq("id", threadId)
    .eq("owner_id", ownerId)
    .maybeSingle();

  if (error) throw new Error("Thread lookup failed");
  if (!thread) return null;
  const rows: ThreadMetricsRow[] = [];

  for (let offset = 0; offset < MAX_MESSAGES; offset += PAGE_SIZE) {
    const page = await supabaseAdmin
      .from("messages")
      .select("*")
      .eq("thread_id", threadId)
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);

    if (page.error) throw new Error("Message read failed");
    for (const row of page.data ?? []) {
      rows.push({
        id: row.id,
        role: row.role,
        createdAt: row.created_at,
        message: readMessage(row as Message, ownerId),
      });
    }
    if ((page.data?.length ?? 0) < PAGE_SIZE) return rows;
  }
  throw new Error("Thread too long to export");
}
