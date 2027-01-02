import "server-only";

import type { MemoryFence, MemoryRecord, MemoryChange } from "./state";

import { z } from "zod";

import {
  erasedRecord,
  memoryRecordSchema,
  MemoryConflict,
  MemoryOff,
  requireCurrentMemory,
} from "./state";

import { encryptForStorage, decryptFromStorage } from "@/lib/crypto/message-encryption";

const counter = z.number().int().nonnegative();
const fenceSchema = z.object({
  enabled: z.boolean(),
  generation: counter,
  sequence: counter,
  invalidated_at: z.string().nullable().optional(),
});
const stored = z.object({
  owner_id: z.string(),
  memory_id: z.string(),
  revision: counter,
  changed_at: counter,
  ciphertext: z.string().nullable(),
  point_id: z.string().nullable(),
  updated_at: z.string(),
  status: memoryRecordSchema.shape.status,
});

export type StoredMemory = { item: MemoryRecord; pointId: string | null; sequence: number };

async function client() {
  return (await import("@/lib/supabase/supabase-admin")).supabaseAdmin;
}

// The default applies only to an existing profile with no previous lifecycle events.
// A missing migration, RLS/configuration problem or transport error must never enable memory.
export async function readMemoryFence(owner: string): Promise<MemoryFence> {
  if (!owner) throw new MemoryOff();
  const { data } = await (await client())
    .rpc("read_memory_fence", { p_owner: owner })
    .throwOnError();

  return fenceSchema.parse(data);
}

/** Fail closed for optional context. Management surfaces use the throwing variant. */
export async function memoryPermit(owner: string, requested = true): Promise<MemoryFence | null> {
  if (!owner || !requested) return null;
  try {
    const fence = await readMemoryFence(owner);

    return fence.enabled ? fence : null;
  } catch {
    return null;
  }
}

export async function memoryStillCurrent(
  owner: string,
  captured?: Pick<MemoryFence, "generation"> | null
) {
  if (!captured) return false;

  return (await memoryPermit(owner))?.generation === captured.generation;
}

function context(owner: string, id: string, version: number) {
  return {
    userId: owner,
    threadId: "memory/" + id + "/" + version,
    fieldName: "memory.lifecycle" as const,
  };
}

export function unpackMemory(owner: string, raw: unknown): StoredMemory {
  const row = stored.parse(raw);
  const { memory_id: id, revision, status } = row;

  if (row.owner_id !== owner) throw new MemoryConflict();
  if (status === "erased" || status === "erasing") {
    return {
      item: erasedRecord(id, revision, row.updated_at, status),
      pointId: null,
      sequence: row.changed_at,
    };
  }

  if (!row.ciphertext?.startsWith("enc:") || !row.point_id) throw new MemoryConflict();
  const plain = decryptFromStorage(row.ciphertext, context(owner, id, revision));
  const item = memoryRecordSchema.parse(JSON.parse(plain));

  if (item.id !== id || item.revision !== revision || item.status !== status)
    throw new MemoryConflict();

  return { item, pointId: row.point_id, sequence: row.changed_at };
}

const RECORD_COLUMNS =
  "owner_id,memory_id,revision,changed_at,ciphertext,point_id,updated_at,status";

export async function readManagedMemories(
  owner: string,
  ids?: string[]
): Promise<Map<string, StoredMemory>> {
  const db = await client();
  const records = new Map<string, StoredMemory>();
  const batch = 80;
  let cursor = "";

  for (let offset = 0; !ids || offset < ids.length; offset += batch) {
    let query = db
      .from("memory_lifecycle_records")
      .select(RECORD_COLUMNS)
      .eq("owner_id", owner)
      .order("memory_id")
      .limit(batch);

    if (ids) query = query.in("memory_id", ids.slice(offset, offset + batch));
    else if (cursor) query = query.gt("memory_id", cursor);
    const { data } = await query.throwOnError();

    for (const raw of data) {
      const row = unpackMemory(owner, raw);

      records.set(row.item.id, row);
      cursor = row.item.id;
    }
    if (!ids && data.length < batch) break;
  }

  return records;
}

type Mutation =
  | { action: "consent"; enabled: boolean }
  | { action: MemoryChange["action"] | "create"; item: MemoryRecord; pointId: string | null };

export async function commitMemory(
  owner: string,
  expected: Pick<MemoryFence, "generation">,
  change: Mutation
) {
  const params =
    change.action === "consent"
      ? { p_enabled: change.enabled }
      : {
          p_revision: change.item.revision - 1,
          p_id: change.item.id,
          p_point: change.pointId,
          p_ciphertext:
            change.pointId === null
              ? null
              : encryptForStorage(
                  JSON.stringify(memoryRecordSchema.parse(change.item)),
                  context(owner, change.item.id, change.item.revision)
                ),
        };
  const { data } = await (
    await client()
  )
    .rpc("commit_memory_change", {
      p_owner: owner,
      p_generation: expected.generation,
      p_action: change.action,
      ...params,
    })
    .throwOnError();

  if (data?.error === "off") throw new MemoryOff();
  if (data?.error === "conflict" || data?.owner_id !== owner) throw new MemoryConflict();

  return fenceSchema.parse(data);
}

export async function checkMemorySnapshot(owner: string, captured: MemoryFence, allowOff = false) {
  const current = await readMemoryFence(owner);

  requireCurrentMemory(current, captured, allowOff);
  if (current.sequence !== captured.sequence) throw new MemoryConflict();
}

export async function reserveIndex(
  owner: string,
  id: string,
  revision: number,
  generation: number
) {
  const { data } = await (
    await client()
  )
    .rpc("reserve_memory_index", {
      p_owner: owner,
      p_id: id,
      p_revision: revision,
      p_generation: generation,
    })
    .throwOnError();

  if (typeof data !== "string") throw new MemoryConflict();

  return data;
}
export async function releaseIndex(owner: string, id: string, token: string) {
  await (await client())
    .from("memory_index_leases")
    .delete()
    .eq("owner_id", owner)
    .eq("memory_id", id)
    .eq("token", token)
    .throwOnError();
}
export async function readyToPurge(owner: string, id: string, revision: number) {
  const { data } = await (
    await client()
  )
    .rpc("memory_ready_to_purge", {
      p_owner: owner,
      p_id: id,
      p_revision: revision,
    })
    .throwOnError();

  return data === true;
}
