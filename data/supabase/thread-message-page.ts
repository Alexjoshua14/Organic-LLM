import "server-only";

import type { Message } from "@/lib/schemas/chat";
import type { supabaseServer } from "@/lib/supabase/server";

import { decodeThreadMessages } from "./message-rows";

import { THREAD_MESSAGE_PAGE_SIZE, type ThreadMessagePage } from "@/lib/chat/thread-message-page";

type MessagePosition = { thread_id: string; created_at: string; role: string; id: string };
type PageDirection = "before" | "after";
export type PageRequest = { direction: PageDirection; cursor: MessagePosition | null };

// An empty thread has no high-water mark yet. Read forward from its first persisted message.
const START = "start";

function encodeCursor(row: MessagePosition): string {
  return Buffer.from(JSON.stringify([row.thread_id, row.created_at, row.role, row.id])).toString(
    "base64url"
  );
}

/** Keep the exact Postgres timestamp. A Date round trip loses the last three digits. */
export function parsePageRequest(threadId: string, params: URLSearchParams): PageRequest | null {
  const before = params.getAll("before");
  const after = params.getAll("after");

  if (before.length + after.length !== 1) return null;
  if (after[0] === START) return { direction: "after", cursor: null };
  const token = before[0] ?? after[0];

  if (!token || token.length > 1024 || !/^[\w-]+$/.test(token)) return null;
  try {
    const tuple: unknown = JSON.parse(Buffer.from(token, "base64url").toString());

    if (!Array.isArray(tuple) || tuple.length !== 4) return null;
    const [thread, timestamp, role, id] = tuple;

    // Only validated fields enter the PostgREST filter. The thread filter always uses the
    // independently authorized route id, even if a cursor is edited or reused on another route.
    if (
      thread !== threadId ||
      typeof timestamp !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp) ||
      !Number.isFinite(Date.parse(timestamp)) ||
      typeof role !== "string" ||
      !/^[a-z_]+$/.test(role) ||
      typeof id !== "string" ||
      !/^[\w.:-]{1,512}$/.test(id)
    )
      return null;

    return {
      direction: before.length ? "before" : "after",
      cursor: { thread_id: threadId, created_at: timestamp, role, id },
    };
  } catch {
    return null;
  }
}

export function queryMessagePage(
  sb: Awaited<ReturnType<typeof supabaseServer>>,
  threadId: string,
  { direction, cursor }: PageRequest = { direction: "before", cursor: null }
) {
  const forward = direction === "after";
  let query = sb
    .from("messages")
    .select("id, thread_id, created_at, role, schema_kind, schema_version, content")
    .eq("thread_id", threadId);

  if (cursor) {
    const at = `"${cursor.created_at}"`;
    const op = forward ? "gt" : "lt";
    const roleOp = forward ? "lt" : "gt";

    query = query.or(
      `created_at.${op}.${at},and(created_at.eq.${at},role.${roleOp}.${cursor.role}),` +
        `and(created_at.eq.${at},role.eq.${cursor.role},id.${op}."${cursor.id}")`
    );
  }

  // One upsert can give a prompt and reply the same timestamp. User precedes assistant
  // chronologically, then id breaks same-role ties. Reverse all three for older pages.
  return query
    .order("created_at", { ascending: forward })
    .order("role", { ascending: !forward })
    .order("id", { ascending: forward })
    .limit(THREAD_MESSAGE_PAGE_SIZE + (forward ? 0 : 1));
}

export function toMessagePage(
  rows: (MessagePosition & Message)[],
  ownerId: string,
  request?: PageRequest
): ThreadMessagePage {
  // The lookahead row determines whether to show the control. Never decrypt or ship it.
  const page = rows.slice(0, THREAD_MESSAGE_PAGE_SIZE);

  if (request?.direction !== "after") page.reverse();
  const newest = page.at(-1) ?? request?.cursor;

  return {
    messages: decodeThreadMessages(page, ownerId),
    olderCursor: rows.length > THREAD_MESSAGE_PAGE_SIZE ? encodeCursor(page[0]!) : null,
    newerCursor: newest ? encodeCursor(newest) : START,
  };
}
