import type { MemoryRecord } from "@/lib/memory/lifecycle/state";

import { z } from "zod";

import { DreamProposalSchema } from "@/lib/memory/dream/types";
import { memoryRecordSchema } from "@/lib/memory/lifecycle/state";

export type MemoryMutation =
  | { action: "archive" | "restore" }
  | { action: "correct"; text: string }
  | { action: "erase" | "retryErase"; confirmErase: true };

const counter = z.number().int().nonnegative();
const consent = z.object({ enabled: z.boolean(), generation: counter });
const collection = consent.extend({ items: z.array(memoryRecordSchema) });
const update = z.object({ item: memoryRecordSchema, generation: counter });
const views = {
  consent,
  active: collection,
  archived: collection,
  review: z.object({
    generation: counter,
    sequence: counter,
    groupsConsidered: counter,
    omittedGroups: counter,
    proposals: z.array(DreamProposalSchema),
  }),
};

export type MemoryConsent = z.infer<typeof consent>;
export type MemoryCollection = z.infer<typeof collection>;
export type OnMemoryResult = (result: z.infer<typeof update> | { error: string }) => void;

const endpoint = "/api/memory/lifecycle";

export class MemoryChangedError extends Error {
  constructor() {
    super("Your memories changed. Refresh to see the latest version before trying again.");
  }
}

async function request(url: string, options: RequestInit): Promise<unknown> {
  const response = await fetch(url, { ...options, cache: "no-store" });

  if (response.status === 409) throw new MemoryChangedError();
  if (!response.ok) throw new Error("Memory service unavailable.");

  return response.json();
}

export async function readMemoryView<T extends keyof typeof views>(
  view: T,
  signal: AbortSignal,
  since?: number
): Promise<z.infer<(typeof views)[T]>> {
  const suffix = since === undefined ? "" : `&since=${since}`;
  const data = await request(`${endpoint}?view=${view}${suffix}`, { signal });

  return views[view].parse(data) as z.infer<(typeof views)[T]>;
}

function write(method: "PATCH" | "POST", body: object) {
  return request(endpoint, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

export async function setMemoryConsent(setting: MemoryConsent) {
  const next = consent.parse(await write("PATCH", setting));

  if (next.enabled !== setting.enabled || next.generation < setting.generation)
    throw new MemoryChangedError();

  return next;
}

export async function changeMemory(
  memory: Pick<MemoryRecord, "id" | "revision">,
  mutation: MemoryMutation,
  generation: number
) {
  const result = update.parse(
    await write("POST", { id: memory.id, revision: memory.revision, generation, ...mutation })
  );
  const { item } = result;
  const expected = {
    archive: ["archived"],
    restore: ["active"],
    correct: ["active"],
    erase: ["erasing", "erased"],
    retryErase: ["erasing", "erased"],
  }[mutation.action];
  // An unsuccessful purge retry can leave the same content-free tombstone pending.
  const retryPending = mutation.action === "retryErase" && item.status === "erasing";

  if (
    result.generation < generation ||
    item.id !== memory.id ||
    !expected.includes(item.status) ||
    item.revision < memory.revision + (retryPending ? 0 : 1)
  )
    throw new MemoryChangedError();

  return result;
}
