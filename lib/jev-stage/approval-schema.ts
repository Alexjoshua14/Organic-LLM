import { z } from "zod";

export const JEV_STAGE_REPLY_EVENT = "organic:jev-stage-reply";
export const JEV_STAGE_CHANGED_EVENT = "organic:jev-stage-changed";
export const JEV_STAGE_SYNC_CHANNEL = "organic:jev-stage-sync";

export const JevApprovalDecisionSchema = z
  .object({
    action: z.literal("decide-approval"),
    id: z.string().regex(/^[\w-]{1,128}$/),
    idempotencyKey: z.uuid(),
    version: z.number().int().positive(),
    snapshotVersion: z.number().int().nonnegative(),
    approved: z.boolean(),
    note: z.string().trim().max(2000).optional(),
  })
  .strict();

export type JevApprovalDecision = z.infer<typeof JevApprovalDecisionSchema>;

export type JevApprovalCard = {
  id: string;
  requestId: string;
  version: number;
  idempotencyKey: string;
  title: string;
  detail: string;
  reason: string;
  estimatedUsd: number | null;
};

export type JevApprovalAttempt = Pick<
  JevApprovalCard,
  "id" | "version" | "title" | "idempotencyKey"
> & {
  status: "claimed" | "executing" | "succeeded" | "failed" | "unknown" | "declined";
  reply: string;
};
