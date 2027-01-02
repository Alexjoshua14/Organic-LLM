import "server-only";

import type { MemoryChange, MemoryFence, MemoryRecord } from "./state";

import {
  commitMemory,
  readManagedMemories,
  readMemoryFence,
  checkMemorySnapshot,
  reserveIndex,
  releaseIndex,
  readyToPurge,
} from "./authority";
import {
  discardCandidate,
  indexCandidate,
  loadLegacy,
  purgeIndex,
  readLegacy,
} from "./index-store";
import { MemoryConflict, MemoryOff, requireCurrentMemory, transitionMemory } from "./state";

import { reviewChangedMemories } from "@/lib/memory/dream";

export const memoryRepository = {
  commit: commitMemory,
  records: readManagedMemories,
  fence: readMemoryFence,
  legacy: readLegacy,
  loadLegacy,
  index: indexCandidate,
  discard: discardCandidate,
  purge: purgeIndex,
  checkSnapshot: checkMemorySnapshot,
  reserveIndex,
  releaseIndex,
  readyToPurge,
};

export type MemoryRepository = typeof memoryRepository;
export type MemoryEdit =
  | Exclude<MemoryChange, { action: "finishErase" }>
  | { action: "retryErase" };

export function lifecycle(repo: MemoryRepository = memoryRepository) {
  async function find(owner: string, id: string) {
    const known = (await repo.records(owner, [id])).get(id);

    return known ?? (await repo.legacy(owner, id));
  }

  async function snapshot(
    owner: string,
    options: { management?: boolean; archive?: boolean } = {}
  ) {
    const fence = await repo.fence(owner);

    if (!options.management && !fence.enabled) throw new MemoryOff();
    const records = await repo.records(owner);

    // Archive and pending erasure status are accessible even if the vector service is down.
    if (!options.archive) await repo.loadLegacy(owner, records);
    await repo.checkSnapshot(owner, fence, !!options.management);

    return {
      fence,
      records: [...records.values()].filter((r) =>
        options.archive ? r.item.status !== "active" : r.item.status === "active"
      ),
    };
  }

  async function review(owner: string, since?: number) {
    const { records, fence } = await snapshot(owner);
    const review = reviewChangedMemories({
      ownerId: owner,
      enabled: fence.enabled,
      memories: records.map(({ item }) => ({
        ownerId: owner,
        id: item.id,
        text: item.text,
        status: item.status,
        revision: item.revision,
        source: item.source,
        scope: item.scope,
        subject: item.subject,
        attribute: item.attribute,
        kind: item.kind,
        validFrom: item.validFrom,
        validUntil: item.validUntil,
        recordedAt:
          item.history.findLast((entry) => entry.action === "correct")?.at ?? item.createdAt,
      })),
      changedIds: records
        .filter((row) => since === undefined || row.sequence > since)
        .map((row) => row.item.id),
    });

    await repo.checkSnapshot(owner, fence);

    return { ...fence, ...review };
  }

  async function publish(
    owner: string,
    fence: MemoryFence,
    item: MemoryRecord,
    action: "correct" | "create"
  ) {
    const authorize = async () => requireCurrentMemory(await repo.fence(owner), fence);

    await authorize();
    let token: string | undefined;
    // Reserve immediately before the external upsert. A failed/unknown upsert leaves
    // a bounded lease so a concurrent erase cannot claim the vector has gone.
    const pointId = await repo.index(owner, item, async () => {
      token = await repo.reserveIndex(owner, item.id, item.revision - 1, fence.generation);
      await authorize();
    });

    try {
      return await repo.commit(owner, fence, { action, item, pointId });
    } catch (error) {
      // A lost response may mean the transaction succeeded. Never retract a possibly committed index.
      // Unreferenced points contain no text and cannot pass the pointer check on reads.
      if (error instanceof MemoryConflict || error instanceof MemoryOff) {
        await repo.discard(owner, pointId).catch(() => undefined);
      }
      throw error;
    } finally {
      if (token) await repo.releaseIndex(owner, item.id, token).catch(() => undefined);
    }
  }

  async function create(owner: string, fence: MemoryFence, item: MemoryRecord) {
    requireCurrentMemory(await repo.fence(owner), fence);
    const existing = (await repo.records(owner, [item.id])).get(item.id);

    if (existing) {
      // The same source event may be replayed. Never write through its correction or tombstone.
      const { item: saved } = existing;
      const source = saved.source;

      if (
        saved.revision !== 1 ||
        saved.status !== "active" ||
        saved.text !== item.text ||
        source.kind !== item.source.kind ||
        source.speaker !== item.source.speaker ||
        source.channel !== item.source.channel ||
        source.threadId !== item.source.threadId ||
        source.messageId !== item.source.messageId ||
        source.callId !== item.source.callId
      )
        throw new MemoryConflict();
      requireCurrentMemory(await repo.fence(owner), fence);

      return saved;
    }
    await publish(owner, fence, item, "create");

    return item;
  }

  async function change(
    owner: string,
    id: string,
    revision: number,
    edit: MemoryEdit,
    expectedGeneration?: number
  ) {
    let fence = await repo.fence(owner);

    if (expectedGeneration !== undefined && fence.generation !== expectedGeneration)
      throw new MemoryConflict();
    const destructive = edit.action === "erase" || edit.action === "retryErase";

    if (!fence.enabled && !destructive && edit.action !== "archive") throw new MemoryOff();
    const row = await find(owner, id);

    if (!row || row.item.revision !== revision || row.item.id !== id) throw new MemoryConflict();
    let item = row.item;

    if (edit.action === "retryErase") {
      if (item.status !== "erasing") throw new MemoryConflict();
    } else {
      item = transitionMemory(item, edit, revision, new Date().toISOString());
      fence =
        edit.action === "correct"
          ? await publish(owner, fence, item, "correct")
          : await repo.commit(owner, fence, {
              action: edit.action,
              item,
              pointId: destructive ? null : row.pointId,
            });
    }

    if (destructive) {
      // The revocation transaction removed the encrypted envelope before this external operation.
      // Never report success when the vector service or final acknowledgement is unavailable.
      try {
        if (!(await repo.readyToPurge(owner, id, item.revision)))
          return { item, generation: fence.generation };
        await repo.purge(owner, id, edit.action === "retryErase");
        const cleared = transitionMemory(
          item,
          { action: "finishErase" },
          item.revision,
          new Date().toISOString()
        );

        fence = await repo.commit(owner, fence, {
          action: "finishErase",
          item: cleared,
          pointId: null,
        });
        item = cleared;
      } catch {
        return { item, generation: fence.generation };
      }
    }

    return { item, generation: fence.generation };
  }

  return { find, snapshot, review, change, create };
}
