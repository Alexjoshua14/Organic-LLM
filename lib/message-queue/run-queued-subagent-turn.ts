import "server-only";

import type { MessageSendQueueRow } from "@/lib/schemas/message-send-queue";

import {
  appendThreadMessagesWithAdmin,
  getSubagentThreadLink,
  listSubagentThreadRows,
  readThreadMessagesWithAdmin,
  saveSubagentActivity,
  setSubagentThreadStatus,
} from "@/data/supabase/subagent-threads";
import { resolveSubagentIdentity } from "@/lib/arcadia/multitask/subagent-identity";
import { getHardSetSubagent } from "@/lib/llm/subagents/hard-set/registry";
import { subagentGoalBrief } from "@/lib/llm/subagents/threads/messages";
import {
  isOwnedSubagentRunHandoff,
  SUBAGENT_HANDOFF_DETACHED,
} from "@/lib/llm/subagents/worker/handoff";
import { runSubagentThreadTurn } from "@/lib/llm/subagents/worker/run-in-thread";
import { spendGuard } from "@/lib/spend-guard";
import { assignmentBinding } from "@/lib/spend-guard/assignments";
import { recordGatewayCallUsage } from "@/lib/usage/record-gateway-call";

/** Queue stores only references; assignment text remains in the encrypted child thread. */
export async function runQueuedSubagentTurn(item: MessageSendQueueRow, ownerId: string) {
  const { reservationId, goalId, modelId } = item.payload.subagentRun!;
  const fund = reservationId
    ? { reservationId, binding: assignmentBinding(goalId, modelId) }
    : undefined;

  try {
    return await runAssignment(item, ownerId, fund);
  } finally {
    if (fund) await spendGuard.releaseAssignment(ownerId, fund.reservationId, fund.binding);
  }
}

async function runAssignment(
  item: MessageSendQueueRow,
  ownerId: string,
  assignmentFund?: { reservationId: string; binding: string }
) {
  const queued = item.payload.subagentRun!;
  const { modelId, effort, tools, goalId, agentId, assignedAt, orchestratorId, messageId } = queued;
  const run = { goalId, agentId, assignedAt, orchestratorId };
  const threadId = item.thread_id;
  const link = await getSubagentThreadLink(threadId, ownerId);

  if (!isOwnedSubagentRunHandoff(link, run)) {
    return {
      ok: false as const,
      error: SUBAGENT_HANDOFF_DETACHED,
    };
  }
  const [assignment] = await readThreadMessagesWithAdmin({
    threadId,
    ownerId,
    limit: 1,
    messageId: messageId ?? run.goalId,
  });

  if (!assignment) return { ok: false as const, error: "Subagent assignment is unavailable" };
  const identity = resolveSubagentIdentity(link.agentId);
  const previousActivity = messageId
    ? (await listSubagentThreadRows(link.parentThreadId, ownerId, { activity: true })).find(
        (row) => row.threadId === threadId
      )?.activity
    : null;
  const result = await runSubagentThreadTurn({
    usageSurface: "arcadia",
    assignmentFund,
    goal: { ...run, goal: subagentGoalBrief(assignment) },
    assignment,
    previousActivity,
    threadId,
    ownerId,
    modelId,
    effort,
    toolAllowlist: tools,
    zeroDataRetention: item.payload.zeroDataRetention === true,
    workerName: identity.name,
    workerRole: identity.role,
    lockedPersona: getHardSetSubagent(link.agentId) ?? undefined,
    store: {
      loadMessages: (id, limit) => readThreadMessagesWithAdmin({ threadId: id, ownerId, limit }),
      loadMessage: async (id, messageId) =>
        (await readThreadMessagesWithAdmin({ threadId: id, ownerId, limit: 1, messageId }))[0] ??
        null,
      appendMessages: (id, messages) =>
        appendThreadMessagesWithAdmin({ threadId: id, ownerId, messages }),
      setStatus: (id, status) => setSubagentThreadStatus({ threadId: id, ownerId, status }),
      saveActivity: (id, record, claim) =>
        saveSubagentActivity({ threadId: id, ownerId, record, claim }),
    },
    recordUsage: (usage) =>
      recordGatewayCallUsage({
        ...usage,
        ownerId,
        surface: "arcadia",
        operation: "subagent_worker",
        route: "/api/chat/queue",
      }),
  });

  return result.completed
    ? { ok: true as const }
    : { ok: false as const, error: "Subagent could not complete the assignment" };
}
