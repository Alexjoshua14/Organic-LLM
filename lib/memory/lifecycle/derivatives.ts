import "server-only";
import type { UIMessage } from "ai";
import type { MemoryFence } from "./state";

import { createHash } from "node:crypto";

import { memoryPermit, memoryStillCurrent } from "./authority";
import { eligibleForProjection } from "./transcript";

import { withoutAssignmentMemories } from "@/lib/llm/subagents/threads/memory-context";

export type MemorySurface = "profile" | `summary:${string}` | `rabbit-hole:${string}`;

export function fingerprint(owner: string, surface: MemorySurface, value: unknown) {
  // Postgres jsonb normalizes object key order. Array order and all scalar values
  // are significant, while a driver's property ordering must not change a stamp.
  const canonical = JSON.stringify([owner, surface, value], (_key, part: unknown) => {
    if (!part || typeof part !== "object" || Array.isArray(part)) return part;
    const fields = part as Record<string, unknown>;

    return Object.fromEntries(
      Object.keys(fields)
        .sort()
        .map((key) => [key, fields[key]])
    );
  });

  return createHash("sha256").update(canonical).digest("hex");
}

async function readStamp(owner: string, surface: MemorySurface) {
  const { supabaseAdmin } = await import("@/lib/supabase/supabase-admin");
  const { data } = await supabaseAdmin
    .from("memory_derivative_versions")
    .select("generation,fingerprint")
    .eq("owner_id", owner)
    .eq("surface", surface)
    .maybeSingle()
    .throwOnError();

  return data as { generation: number; fingerprint: string } | null;
}

/** Only untouched accounts may read an existing, pre-migration projection. Never
 * assign the present generation to an old projection because it happens to exist. */
export async function eligibleDerivative<T>(
  owner: string,
  surface: MemorySurface,
  value: T,
  deps = { permit: memoryPermit, read: readStamp, current: memoryStillCurrent }
): Promise<T | null> {
  if (value == null || value === "") return null;
  try {
    const fence = await deps.permit(owner);

    if (!fence) return null;
    if (fence.generation === 0) return value;
    const stamp = await deps.read(owner, surface);

    if (
      !stamp ||
      stamp.generation !== fence.generation ||
      stamp.fingerprint !== fingerprint(owner, surface, value)
    )
      return null;

    return (await deps.current(owner, fence)) ? value : null;
  } catch {
    return null;
  }
}

export async function stampDerivative(
  owner: string,
  surface: MemorySurface,
  value: unknown,
  fence: MemoryFence
) {
  const { supabaseAdmin } = await import("@/lib/supabase/supabase-admin");
  const { data } = await supabaseAdmin
    .rpc("stamp_memory_derivative", {
      p_owner: owner,
      p_generation: fence.generation,
      p_surface: surface,
      p_fingerprint: fingerprint(owner, surface, value),
    })
    .throwOnError();

  return data === true;
}

async function messagesAfter(thread: string, ids: string[], cutoff: string) {
  const { supabaseServer } = await import("@/lib/supabase/server");
  const sb = await supabaseServer();
  const keep = new Set<string>();

  for (let start = 0; start < ids.length; start += 80) {
    const { data } = await sb
      .from("messages")
      .select("id")
      .eq("thread_id", thread)
      .gt("created_at", cutoff)
      .in("id", ids.slice(start, start + 80))
      .throwOnError();

    for (const row of data) keep.add(row.id);
  }

  return keep;
}

/** Old chat remains readable as a conversation. A discarded summary must not be rebuilt
 * from the same pre-revocation transcript on the next refresh. The database owns time. */
export async function eligibleSummaryMessages(
  thread: string,
  messages: UIMessage[],
  fence: MemoryFence,
  load = messagesAfter
) {
  if (!fence.enabled) return [];
  const safe = messages
    .filter((message) => eligibleForProjection(message, fence.generation))
    .map(withoutAssignmentMemories);

  if (!fence.generation) return safe;
  if (!fence.invalidated_at) return [];
  const ids = await load(
    thread,
    safe.map((m) => m.id),
    fence.invalidated_at
  );

  return safe.filter((m) => ids.has(m.id));
}

/** Validate a whole Settings page without a query per chat. Never serve an old
 * preview simply because the canonical summary was superseded. */
export async function visibleSummaryPreviews<
  T extends { id: string; conversationSummary: string | null },
>(owner: string, rows: T[]): Promise<T[]> {
  if (!rows.some((row) => row.conversationSummary)) return rows;
  const hide = () => rows.map((row) => ({ ...row, conversationSummary: null }));

  try {
    const fence = await memoryPermit(owner);

    if (!fence) return hide();
    if (!fence.generation) return rows;
    const { supabaseAdmin } = await import("@/lib/supabase/supabase-admin");
    const { data } = await supabaseAdmin
      .from("memory_derivative_versions")
      .select("surface,fingerprint")
      .eq("owner_id", owner)
      .eq("generation", fence.generation)
      .in(
        "surface",
        rows.map((row) => "summary:" + row.id)
      )
      .throwOnError();

    if (!(await memoryStillCurrent(owner, fence))) return hide();
    const stamps = new Map(data.map((row) => [row.surface, row.fingerprint]));

    return rows.map((row) => {
      const surface = `summary:${row.id}` as const;

      return row.conversationSummary &&
        stamps.get(surface) === fingerprint(owner, surface, row.conversationSummary)
        ? row
        : { ...row, conversationSummary: null };
    });
  } catch {
    return hide();
  }
}
