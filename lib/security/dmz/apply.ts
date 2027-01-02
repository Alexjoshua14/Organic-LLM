import type { Result } from "@/types";
import type { DmzQuarantineEntry } from "./types";

import { getUserQuarantineRef } from "./quarantine-store";
import { listQuarantineEntries } from "./quarantine";

import { addMemoryForUser, archiveMemoryForUser } from "@/lib/memory/operations";
import { memoryPermit } from "@/lib/memory/lifecycle/authority";
import { createLogger } from "@/lib/logger";

const logger = createLogger("lib/security/dmz/apply.ts");

export async function applyApprovedQuarantineEntry(
  userId: string,
  entry: DmzQuarantineEntry
): Promise<string[]> {
  const permit = await memoryPermit(userId);

  if (!permit || entry.userId !== userId || entry.status !== "approved") return [];
  const header = entry.intakeSummary
    ? `${entry.intakeSummary}\n\n`
    : `Approved DMZ intelligence (${entry.provider} · ${entry.subjectKey})\n\n`;

  const content = `${header}${entry.sanitizedText}`.slice(0, 12_000);

  const result = await addMemoryForUser(userId, {
    messages: [{ role: "user", content }],
    metadata: {
      source: "dmz_intake",
      provider: entry.provider,
      subjectKey: entry.subjectKey,
      dmzEntryId: entry.id,
    },
    infer: true,
    generation: permit.generation,
  });

  if (result.error || !result.data?.results?.length) {
    logger.error("applyApprovedQuarantineEntry", result.error ?? "No memory results");

    return [];
  }

  return result.data.results.map((r) => r.id).filter((id): id is string => Boolean(id));
}

export async function undoDmzIntake(
  userId: string,
  entryId: string
): Promise<Result<{ deletedMemoryIds: string[] }>> {
  const list = getUserQuarantineRef(userId);
  const entry = list.find((e) => e.id === entryId);

  if (!entry) {
    return { data: null, error: new Error("Quarantine entry not found") };
  }

  const deletedMemoryIds: string[] = [];

  if (entry.memoryIds?.length) {
    for (const memoryId of entry.memoryIds) {
      // An approval owns only the first revision it created. A legacy ID or a
      // corrected, restored or otherwise changed memory needs explicit review.
      const result = await archiveMemoryForUser(userId, memoryId, 1, entry.id);

      if (result.data) deletedMemoryIds.push(memoryId);
    }
    entry.memoryIds = entry.memoryIds.filter((id) => !deletedMemoryIds.includes(id));
    if (entry.memoryIds.length)
      return {
        data: null,
        error: new Error("Some memories could not be archived. Review them in Memory settings."),
      };
  }

  entry.memoryIds = [];
  entry.rawText = "";
  entry.sanitizedText = "";
  entry.status = "rejected";
  entry.reviewedAt = Date.now();
  entry.reviewNote = "Undone by user. Memories archived.";

  return { data: { deletedMemoryIds }, error: null };
}

export function findQuarantineEntry(
  userId: string,
  entryId: string
): DmzQuarantineEntry | undefined {
  return listQuarantineEntries(userId).find((e) => e.id === entryId);
}
