import "server-only";

import type { Message, SearchMemoryOptions, SearchResult } from "mem0ai/oss";
import type { UIMessage } from "ai";
import type { MemorySource } from "./lifecycle/state";

import { getMemory } from "./client";
import { checkMemorySnapshot, readManagedMemories, readMemoryFence } from "./lifecycle/authority";
import { hydrateLegacyHits, resolveHits, searchIds, toMemoryItem } from "./lifecycle/index-store";
import { ingestEvidence, userEvidence } from "./lifecycle/ingest";
import { lifecycle } from "./lifecycle/service";
import { isCurrentlyApplicable, MemoryOff, requireCurrentMemory } from "./lifecycle/state";

import { recordMemorySearchAvailability } from "@/lib/runtime/memory-availability";
import { isRedactPIIInMemoryEnabled, redactPII } from "@/lib/pii/redact";
import {
  diagnoseMemoryStoreFailure,
  MemoryUnavailableError,
} from "@/lib/memory/memory-store-failure";
import { runMemoryStore } from "@/lib/memory/run-memory-store";

function safeText(text: string) {
  return isRedactPIIInMemoryEnabled() ? redactPII(text) : text;
}

export async function getMemoryById(memoryId: string, userId: string) {
  const fence = await readMemoryFence(userId);

  if (!fence.enabled) throw new MemoryOff();
  const row = await lifecycle().find(userId, memoryId);

  await checkMemorySnapshot(userId, fence);

  return row && isCurrentlyApplicable(row.item) ? { ...toMemoryItem(row.item), userId } : null;
}

/**
 * Undo is an owner management action, including when recall is disabled.
 * Return only identity, revision and import binding. Never expose the claim
 * or use arbitrary legacy metadata as authority to retract an import.
 */
export async function getArchiveTarget(memoryId: string, userId: string) {
  const fence = await readMemoryFence(userId);
  const row = await lifecycle().find(userId, memoryId);

  await checkMemorySnapshot(userId, fence, true);
  if (!row || row.item.id !== memoryId || row.item.status !== "active") return null;
  const { id, revision, source } = row.item;

  return {
    id,
    userId,
    revision,
    dmzEntryId:
      source.kind !== "legacy" &&
      source.channel === "dmz_intake" &&
      source.speaker === "other" &&
      source.messageId === row.item.metadata?.dmzEntryId
        ? source.messageId
        : undefined,
  };
}

/** Only a candidate source. Never propagate caller-supplied owner, filter or agent overrides. */
export async function searchMemories(
  query: string,
  userId: string,
  options?: SearchMemoryOptions
): Promise<SearchResult> {
  if (!userId) throw new Error("User ID is required");
  if (!query.trim()) return { results: [], relations: [] };
  const fence = await readMemoryFence(userId);

  if (!fence.enabled) throw new MemoryOff();
  const limit = Math.min(200, Math.max(1, Math.floor(Number(options?.limit) || 3)));

  try {
    // Backfill candidates that are stale or archived. Bound the cost of a sparse active set.
    let accepted: ReturnType<typeof resolveHits> = [];
    let size = limit;

    for (let attempt = 0; attempt < 4; attempt++) {
      const found = await runMemoryStore("searchMemories", () =>
        getMemory().search(query, { userId, limit: size })
      );
      const ids = searchIds(userId, found.results);
      const records = await readManagedMemories(userId, ids);

      const eligible = await hydrateLegacyHits(userId, ids, records);

      accepted = resolveHits(userId, found.results, eligible);
      if (accepted.length >= limit || found.results.length < size || size >= 1000) break;
      size = Math.min(1000, Math.max(16, size * 3));
    }
    requireCurrentMemory(await readMemoryFence(userId), fence);
    recordMemorySearchAvailability("available");

    return { results: accepted.slice(0, limit), relations: [] };
  } catch (error) {
    const { kind } = diagnoseMemoryStoreFailure(error);

    if (kind === "embedder" || kind === "network" || kind === "qdrant" || kind === "sqlite") {
      recordMemorySearchAvailability("unavailable");
    }
    throw new MemoryUnavailableError(kind);
  }
}

export async function getAllMemories(userId: string): Promise<SearchResult> {
  if (!userId) throw new Error("User ID is required");
  try {
    const { records } = await lifecycle().snapshot(userId);

    return {
      results: records
        .filter(({ item }) => isCurrentlyApplicable(item))
        .map(({ item }) => toMemoryItem(item)),
      relations: [],
    };
  } catch (error) {
    if (error instanceof MemoryOff) throw error;
    throw new MemoryUnavailableError(diagnoseMemoryStoreFailure(error).kind);
  }
}

export async function addLatestMessagesToMemory(
  messages: UIMessage[],
  userId: string,
  chatId?: string,
  generation?: number
): Promise<SearchResult> {
  const inputs = userEvidence(messages).map(({ messageId, text }) => ({
    text: safeText(text),
    source: {
      kind: "inferred",
      speaker: "user",
      channel: "conversation",
      messageId,
      threadId: chatId,
    } satisfies MemorySource,
  }));

  return ingestEvidence(userId, inputs, generation);
}

export async function addMemory(
  messages: Message[],
  userId: string,
  options: {
    metadata?: Record<string, unknown>;
    infer?: boolean;
    generation?: number;
    sourceMessageId?: string;
    sourceCallId?: string;
  }
): Promise<SearchResult> {
  const metadata = options.metadata ?? {};
  const channel = String(metadata.source ?? "import").slice(0, 80);
  const verbatim = options.infer === false;
  const ref =
    options.sourceMessageId ??
    (typeof metadata.dmzEntryId === "string" ? metadata.dmzEntryId : undefined);
  const threadId =
    typeof metadata.chat_id === "string" && metadata.chat_id ? metadata.chat_id : undefined;

  // Stage and DMZ wrap generated/imported text in a user role. Do not attribute it to the owner.
  // Delphi is an intentional tool save, not evidence that the user spoke the generated phrasing.
  const inputs = messages.flatMap((message, index) => {
    if (message.role !== "user" || typeof message.content !== "string") return [];
    const source: MemorySource = {
      kind: verbatim && channel !== "delphi" ? "explicit" : "inferred",
      speaker: channel === "delphi" ? "assistant" : "other",
      channel,
      threadId,
      messageId: ref && messages.length > 1 ? ref + "-" + index : ref,
      callId: options.sourceCallId,
    };

    return [{ text: safeText(message.content), source, metadata, verbatim }];
  });

  return ingestEvidence(userId, inputs, options.generation);
}

/** Compatibility for Delphi Undo and DMZ retraction. Destructive erasure is a different API. */
export async function archiveMemory(memoryId: string, userId: string, revision: number) {
  const { item } = await lifecycle().change(userId, memoryId, revision, { action: "archive" });

  return item.status === "archived";
}

/** Legacy bulk action is recoverable. Restarting only processes the remaining active records. */
export async function archiveAllMemories(userId: string): Promise<boolean> {
  const { records } = await lifecycle().snapshot(userId, { management: true });

  for (const { item } of records) {
    if (!(await archiveMemory(item.id, userId, item.revision))) return false;
  }

  return !(await lifecycle().snapshot(userId, { management: true })).records.length;
}
