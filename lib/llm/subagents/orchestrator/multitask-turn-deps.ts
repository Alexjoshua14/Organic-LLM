import "server-only";

import type { MultitaskTurnDeps } from "@/lib/llm/subagents/orchestrator/prepare-multitask-turn";

import { after } from "next/server";

import {
  appendThreadMessagesWithAdmin,
  ensureSubagentThread,
  getSubagentThreadLink,
  isThreadArcadiaMultitaskEnabled,
  listSubagentThreadRows,
  readThreadMessagesWithAdmin,
  setSubagentThreadStatus,
} from "@/data/supabase/subagent-threads";
import { insertQueuedMessage } from "@/data/supabase/message-send-queue";
import { getHardSetShellAgentId } from "@/data/supabase/subagent-shells";
import { createSupabaseWorktableStore } from "@/data/supabase/subagent-worktable";
import { sumLlmUsageCostUsd } from "@/data/supabase/llm-usage";
import { recordGatewayCallUsage } from "@/lib/usage/record-gateway-call";
import { resolveSubagentIdentity } from "@/lib/arcadia/multitask/subagent-identity";
import { getHardSetSubagent } from "@/lib/llm/subagents/hard-set/registry";
import {
  bindSubagentMemory,
  createDefaultContextSources,
} from "@/lib/llm/subagents/orchestrator/context-source-deps";

/**
 * Real persistence for {@link prepareArcadiaMultitaskTurn}: Supabase (admin, owner-scoped),
 * usage events, and Next `after` so subagent runs outlive the orchestrator's stream.
 */
export function createMultitaskTurnDeps(args: {
  ownerId: string;
  memoryGeneration?: number;
  clerkUserId: string;
  route: string;
}): MultitaskTurnDeps {
  const { ownerId, route } = args;

  return {
    getLink: (threadId) => getSubagentThreadLink(threadId, ownerId),
    getHardSetShellAgentId: (threadId) => getHardSetShellAgentId(threadId, ownerId),
    isMultitaskEnabled: (threadId) => isThreadArcadiaMultitaskEnabled(threadId, ownerId),
    listChildren: (parentThreadId) => listSubagentThreadRows(parentThreadId, ownerId),
    ensureChild: ({ parentThreadId, agentId, title }) =>
      ensureSubagentThread({ ownerId, parentThreadId, agentId, title }),
    loadMessages: (threadId, limit) => readThreadMessagesWithAdmin({ threadId, ownerId, limit }),
    inspectWorkerInput: async (input) => {
      const { inspectWorkerInput } = await import("@/lib/llm/subagents/worker/prepare-input");
      const identity = resolveSubagentIdentity(input.agentId);

      return inspectWorkerInput({
        ...input,
        ownerId,
        workerName: identity.name,
        workerRole: identity.role,
        lockedPersona: getHardSetSubagent(input.agentId) ?? undefined,
      });
    },
    appendMessages: (threadId, messages) =>
      appendThreadMessagesWithAdmin({ threadId, ownerId, messages }),
    setStatus: (threadId, status) => setSubagentThreadStatus({ threadId, ownerId, status }),
    openWorktable: (threadId) => createSupabaseWorktableStore({ threadId, ownerId }),
    sumSpendSince: (since) => sumLlmUsageCostUsd({ ownerId, since, until: new Date() }),
    recordUsage: ({ modelId, usage, providerMetadata, operation }) =>
      recordGatewayCallUsage({ ownerId, modelId, usage, providerMetadata, operation, route }),
    contextSources: createDefaultContextSources(ownerId),
    memoryAccess: bindSubagentMemory(ownerId, args.memoryGeneration),
    enqueueWorker: async ({ goal, threadId, zeroDataRetention, memoryGeneration, ...settings }) => {
      const { goalId, agentId, assignedAt, orchestratorId } = goal;
      const queued = await insertQueuedMessage({
        id: goal.goalId,
        ownerId,
        threadId,
        body: "Subagent assignment",
        payload: {
          experience: "arcadia",
          zeroDataRetention,
          ...(memoryGeneration !== undefined && memoryGeneration === args.memoryGeneration
            ? { memoryGeneration }
            : {}),
          subagentRun: { goalId, agentId, assignedAt, orchestratorId, ...settings },
        },
      });

      if (!queued) throw new Error("Could not queue subagent assignment");
      after(async () => {
        const { tryDispatchThreadQueue } = await import("@/lib/message-queue/dispatch");

        await tryDispatchThreadQueue({ ownerId, clerkUserId: args.clerkUserId, threadId });
      });
    },
  };
}
