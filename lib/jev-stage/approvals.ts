import "server-only";

import type { JevApprovalCard, JevApprovalDecision } from "./approval-schema";

import { generateText, stepCountIs, type ModelMessage, type ToolSet } from "ai";

import { isSavedMemoryTool, jevPromptState, usedSavedMemory } from "./memory-boundary";
import { createJevAppTools } from "./app-tools";
import { createStageErgonReadTools } from "./ergon-read";
import { maxOutputTokensForBudget } from "./budget";
import { jevStageKeys, mutateJevStage, readJevStage } from "./store";
import { placeStrataPiece, strataCapacityNote, type StrataReceipt } from "./strata-piece";

import {
  decryptFromStorage,
  encryptForStorage,
  isEncryptedPayload,
} from "@/lib/crypto/message-encryption";
import { createStageTurnTools } from "@/lib/stage/agent";
import { createLlmBudgetHooks } from "@/lib/plans/llm-budget-hooks";
import { redis } from "@/lib/redis/redis";

const APPROVAL_TTL_SECONDS = 15 * 60;

export type PendingJevApproval = JevApprovalCard & {
  requestId: string;
  toolName: string;
  toolCallId: string;
  input: unknown;
  model: string;
  request: string;
};

function keys(ownerId: string, id: string) {
  const { prefix } = jevStageKeys(ownerId);

  return { index: `${prefix}:approvals`, entry: `${prefix}:approval:${id}` };
}

function cryptoContext(ownerId: string, id: string) {
  return {
    userId: ownerId,
    threadId: `jev-stage:approval:${id}`,
    fieldName: "jev-stage.bundle" as const,
  };
}

function decode(ownerId: string, id: string, value: unknown): PendingJevApproval | null {
  if (typeof value !== "string" || !isEncryptedPayload(value)) return null;

  return JSON.parse(decryptFromStorage(value, cryptoContext(ownerId, id))) as PendingJevApproval;
}

export async function saveJevApproval(ownerId: string, approval: PendingJevApproval) {
  const { index, entry } = keys(ownerId, approval.id);
  const encrypted = encryptForStorage(
    JSON.stringify(approval),
    cryptoContext(ownerId, approval.id)
  );

  await redis
    .multi()
    .set(entry, encrypted, { ex: APPROVAL_TTL_SECONDS })
    .zremrangebyscore(index, "-inf", Date.now())
    .zadd(index, { score: Date.now() + APPROVAL_TTL_SECONDS * 1000, member: approval.id })
    .expire(index, APPROVAL_TTL_SECONDS)
    .exec();
}

export async function listJevApprovals(
  ownerId: string,
  requestId?: string
): Promise<JevApprovalCard[]> {
  const { index } = keys(ownerId, "");
  const ids = await redis.zrange<string[]>(index, Date.now(), "+inf", { byScore: true });

  if (!ids.length) return [];
  const values = await redis.mget(...ids.map((id) => keys(ownerId, id).entry));

  return ids.flatMap((id, i) => {
    const approval = decode(ownerId, id, values[i]);

    return approval && (requestId === undefined || approval.requestId === requestId)
      ? [
          {
            id,
            title: approval.title,
            detail: approval.detail,
            reason: approval.reason,
            estimatedUsd: approval.estimatedUsd,
          },
        ]
      : [];
  });
}

export async function clearJevApprovals(ownerId: string) {
  await redis.del(keys(ownerId, "").index);
}

async function claimApproval(ownerId: string, id: string) {
  const { entry, index } = keys(ownerId, id);
  const value = await redis.eval<string[], string | null>(
    `if not redis.call('ZSCORE', KEYS[2], ARGV[1]) then return nil end
     local value = redis.call('GET', KEYS[1])
     redis.call('DEL', KEYS[1])
     redis.call('ZREM', KEYS[2], ARGV[1])
     return value`,
    [entry, index],
    [id]
  );

  return decode(ownerId, id, value);
}

export async function resolveJevApproval(args: {
  ownerId: string;
  clerkUserId: string;
  decision: JevApprovalDecision;
}) {
  const { ownerId, clerkUserId, decision } = args;
  const strataReceipts = new Map<string, StrataReceipt>();
  // Build allowed tools before claiming so a transient connector lookup can be retried.
  const current = await readJevStage(ownerId);
  const available: ToolSet = {
    ...createStageTurnTools(ownerId, { memory: false, webSearch: true }),
    ...(await createStageErgonReadTools(ownerId)),
    ...(await createJevAppTools(
      ownerId,
      jevPromptState(current.stage, current.insights),
      strataReceipts
    )),
  };
  const pending = await claimApproval(ownerId, decision.id);

  if (!pending) return null;
  // An approval issued before the privacy boundary changed cannot re-enable a lookup.
  if (
    isSavedMemoryTool(pending.toolName) ||
    current.insights.some((item) => item.turnId === pending.requestId && usedSavedMemory(item))
  )
    return null;
  const selected = available[pending.toolName];
  const fallback = decision.approved
    ? "The approved action could not be confirmed. Check the target before retrying."
    : "I declined the proposed action.";
  let reply = fallback;

  if (selected || !decision.approved) {
    const messages: ModelMessage[] = [
      { role: "user", content: pending.request },
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolName: pending.toolName,
            toolCallId: pending.toolCallId,
            input: pending.input,
          },
          { type: "tool-approval-request", approvalId: pending.id, toolCallId: pending.toolCallId },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-approval-response",
            approvalId: pending.id,
            approved: decision.approved,
            reason: decision.note || undefined,
          },
        ],
      },
    ];
    const budget = createLlmBudgetHooks({
      ownerId,
      clerkUserId,
      modelId: pending.model,
      operation: "jev-stage.approval",
      route: "/api/prototypes/jev-stage",
    });

    try {
      const result = await generateText({
        ...budget,
        model: pending.model,
        messages,
        system:
          "Report the actual tool outcome accurately. A declined action stays declined. The user's optional note accompanies their decision. Do not execute a revised action or claim the note changed the approved arguments.",
        tools: selected ? { [pending.toolName]: selected } : undefined,
        activeTools: [],
        toolChoice: "none",
        stopWhen: stepCountIs(1),
        maxOutputTokens: Math.min(800, maxOutputTokensForBudget(pending.model)),
        abortSignal: AbortSignal.timeout(60_000),
        providerOptions: { gateway: { zeroDataRetention: true } },
      });

      reply = result.text.trim() || fallback;
    } catch {
      // The submitted decision was claimed. An external write may already have happened.
      reply = fallback;
    }
  }

  // Approval replay executes before the SDK's first response step. Its narration may fail
  // independently of the write. Accept only a receipt for this claimed call.
  const receipt = decision.approved && strataReceipts.get(pending.toolCallId);

  if (receipt && reply === fallback)
    reply = receipt.show ? "Opened the Strata page." : "Saved the Strata page.";
  const bundle = await mutateJevStage(
    ownerId,
    (current) => {
      const stage = receipt ? placeStrataPiece(current.stage, receipt) : current.stage;

      if (!stage && receipt) reply = strataCapacityNote(receipt);

      return {
        ...current,
        stage: {
          ...(stage ?? current.stage),
          revision: current.stage.revision + 1,
          updatedAt: new Date().toISOString(),
          messages: [
            ...current.stage.messages,
            {
              id: crypto.randomUUID(),
              role: "user" as const,
              text: `${decision.approved ? "Approved" : "Declined"}: ${pending.title}.${decision.note ? ` ${decision.note}` : ""}`,
            },
            { id: crypto.randomUUID(), role: "assistant" as const, text: reply },
          ].slice(-24),
        },
      };
    },
    AbortSignal.timeout(10_000)
  );

  return { bundle, reply };
}
