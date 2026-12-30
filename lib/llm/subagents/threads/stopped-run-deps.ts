import "server-only";

import type { StoppedRunDeps } from "./stopped-run";

import {
  getQueuedMessage,
  insertQueuedMessage,
  listOpenQueuedMessages,
  releaseThreadStream,
  updateQueuedMessageStatus,
} from "@/data/supabase/message-send-queue";
import {
  appendThreadMessagesWithAdmin,
  listSubagentThreadRows,
  moveSubagentThreadStatus,
  readThreadMessagesWithAdmin,
} from "@/data/supabase/subagent-threads";
import { releaseDeadSubagentLease } from "@/lib/chat/stream-admission";

/** Real persistence for dismissing or resuming one subagent: Supabase (admin, owner-scoped). */
export function createStoppedRunDeps(scope: {
  ownerId: string;
  orchestratorThreadId: string;
  threadId: string;
  observedStatusAt: number | null;
}): StoppedRunDeps {
  const { ownerId, orchestratorThreadId, threadId } = scope;

  return {
    observedStatusAt: scope.observedStatusAt,
    loadRow: async () =>
      (await listSubagentThreadRows(orchestratorThreadId, ownerId)).find(
        (row) => row.threadId === threadId
      ) ?? null,
    loadMessages: (limit) => readThreadMessagesWithAdmin({ threadId, ownerId, limit }),
    loadMessage: async (messageId) =>
      (await readThreadMessagesWithAdmin({ threadId, ownerId, limit: 1, messageId }))[0] ?? null,
    moveStatus: (from, to) => moveSubagentThreadStatus({ threadId, ownerId, from, to }),
    appendMessage: (message) =>
      appendThreadMessagesWithAdmin({ threadId, ownerId, messages: [message] }),
    listOpenItems: () => listOpenQueuedMessages({ ownerId, threadId, throwOnError: true }),
    loadItem: (id) => getQueuedMessage({ id, ownerId, threadId }),
    enqueue: async ({ id, zeroDataRetention, subagentRun }) =>
      Boolean(
        await insertQueuedMessage({
          id,
          ownerId,
          threadId,
          body: "Subagent assignment, resumed",
          payload: { experience: "arcadia", zeroDataRetention, subagentRun },
        })
      ),
    clearDeadRun: async (items) => {
      // Only free the dispatches checked before the status change. Another may have started since.
      const dead = items.filter(
        (item) =>
          item.owner_id === ownerId &&
          item.thread_id === threadId &&
          item.payload.subagentRun &&
          item.status === "dispatching"
      );

      if (!dead.length) return;
      await releaseDeadSubagentLease({ ownerId, threadId });
      for (const item of dead) {
        // The update matches this exact marker, preserving any chat the user started since.
        await releaseThreadStream({ threadId, ownerId, streamId: `queue:${item.id}` });
        await updateQueuedMessageStatus({
          id: item.id,
          status: "failed",
          error: "The run was cut off",
        });
      }
    },
  };
}
