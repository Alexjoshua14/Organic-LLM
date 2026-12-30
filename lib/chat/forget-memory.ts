"use server";

import { deleteMemoryForCurrentUser } from "@/lib/memory/operations";

/** Delphi Undo is reversible. The separate irreversible action requires confirmation. */
export async function forgetMemory(memoryId: string, revision: number) {
  if (!Number.isSafeInteger(revision) || revision < 0)
    return { data: null, error: "Memory changed. Refresh and try again." };

  return deleteMemoryForCurrentUser(memoryId, revision);
}
