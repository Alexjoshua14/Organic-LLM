import "server-only";

import type { StoppedRunDeps } from "./stopped-run";

import {
  getQueuedMessage,
  getThreadActiveStreamId,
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
}): StoppedRunDeps {
  const { ownerId, orchestratorThreadId, threadId } = scope;
  const listOpenItems = () => listOpenQueuedMessages({ ownerId, threadId });

  return {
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
    listOpenItems,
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
    clearDeadRun: async () => {
      const dead = (await listOpenItems()).filter(
        (item) => item.payload.subagentRun && item.status === "dispatching"
      );
      const streamId = await getThreadActiveStreamId(threadId);

      await releaseDeadSubagentLease({ ownerId, threadId });
      for (const item of dead) {
        // The marker may since belong to the user's own chat with this subagent. Leave that one.
        if (streamId === `queue:${item.id}`)
          await releaseThreadStream({ threadId, ownerId, streamId });
        await updateQueuedMessageStatus({
          id: item.id,
          status: "failed",
          error: "The run was cut off",
        });
      }
    },
  };
}
