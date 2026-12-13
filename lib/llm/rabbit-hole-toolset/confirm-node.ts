import type { RabbitHoleToolsetDeps } from "./deps";

import { confirmWrite, ReadBackDenied, type WriteReceipt } from "@/lib/llm/write-receipts";

/**
 * Read a just-scheduled node back through the signed-in user (COA-650). Confirms the node was
 * recorded with this question and parent, not that its article finished generating.
 */
export function confirmRabbitHoleNode({
  deps,
  sbUserId,
  sessionId,
  nodeId,
  question,
  parentNodeId,
}: {
  deps: Pick<RabbitHoleToolsetDeps, "getSession" | "getSessionOwnerId" | "getReadSession">;
  sbUserId: string;
  sessionId: string;
  nodeId: string;
  question: string;
  parentNodeId?: string | null;
}): Promise<WriteReceipt> {
  return confirmWrite({
    store: "rabbit_hole",
    id: nodeId,
    read: async () => {
      const ownerId = await deps.getSessionOwnerId(sessionId);

      if (!ownerId) return null;
      if (ownerId !== sbUserId) throw new ReadBackDenied();

      const res = deps.getReadSession
        ? await deps.getReadSession(sessionId, { kind: "outline", nodeId })
        : await deps.getSession(sessionId);

      if (res.error) throw new Error("Rabbit hole read-back failed");

      const node = res.data?.nodesById[nodeId];

      return node
        ? { node, parent: res.data?.path.find((step) => step.nodeId === nodeId)?.parentNodeId }
        : null;
    },
    mismatched: ({ node, parent }) => [
      ...(node.userQuestion.trim() === question.trim() ? [] : ["query"]),
      ...(!parentNodeId || parent === parentNodeId ? [] : ["parentNodeId"]),
    ],
    timestamp: ({ node }) => node.createdAt,
  });
}
