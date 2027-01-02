import type { WorkerGoal } from "@/lib/schemas/subagent-runtime";

import { z } from "zod";

import { CHAT_EXPERIENCES } from "@/lib/chat/chat-experience";
import { ChatEffortLevelSchema, type ChatEffortLevel } from "@/lib/schemas/chat-effort";
import { ChatGenerationModelSchema } from "@/lib/schemas/chat";

const QueueExperienceSchema = z.enum(CHAT_EXPERIENCES);

export const MessageSendQueueStatusSchema = z.enum([
  "pending",
  "blocked_streaming",
  "blocked_budget",
  "dispatching",
  "sent",
  "failed",
  "cancelled",
]);

export type MessageSendQueueStatus = z.infer<typeof MessageSendQueueStatusSchema>;

/** Active / visible-to-user statuses (not yet finished). */
export const OPEN_QUEUE_STATUSES: MessageSendQueueStatus[] = [
  "pending",
  "blocked_streaming",
  "blocked_budget",
  "dispatching",
];

export const MessageSendQueuePayloadSchema = z.object({
  model: ChatGenerationModelSchema.optional(),
  effort: ChatEffortLevelSchema.optional(),
  webSearch: z.boolean().optional(),
  memory: z.boolean().optional(),
  speechFriendly: z.boolean().optional(),
  zeroDataRetention: z.boolean().optional(),
  experience: QueueExperienceSchema.optional(),
  messageSearch: z.boolean().optional(),
  timeZone: z.string().max(64).optional(),
});

export type MessageSendQueuePayload = z.infer<typeof MessageSendQueuePayloadSchema>;

export const EnqueueMessageSchema = z.object({
  threadId: z.string().uuid(),
  body: z.string().trim().min(1).max(100_000),
  targetAgentId: z.string().min(1).max(128).optional(),
  payload: MessageSendQueuePayloadSchema.optional(),
});

export type EnqueueMessageInput = z.infer<typeof EnqueueMessageSchema>;

/** What the orchestrator chose for one queued assignment. Server-written only. */
export type SubagentRunSettings = {
  modelId: string;
  effort?: ChatEffortLevel;
  /** Narrows the subagent's tool policy; it can never add to it. */
  tools?: string[];
  /** The message that starts this run when it isn't the assignment itself: a resumed run. */
  messageId?: string;
  /** Spend limiter hold (COA-902) to reconcile against this run. */
  reservationId?: string;
};

export type MessageSendQueueRow = {
  id: string;
  owner_id: string;
  thread_id: string;
  target_agent_id: string | null;
  body: string;
  /** Internal heartbeat cause is never accepted by the public enqueue schema. */
  payload: MessageSendQueuePayload & {
    /** Set at admission, never read from the client schema. Older jobs run without memory. */
    memoryGeneration?: number;
    heartbeatMessageId?: string;
    subagentRun?: Omit<WorkerGoal, "goal"> & SubagentRunSettings;
  };
  position: number;
  status: MessageSendQueueStatus;
  hold_reason: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
  dispatched_at: string | null;
  sent_at: string | null;
};
