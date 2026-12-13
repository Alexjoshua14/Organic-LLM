import { z } from "zod";

export const JEV_STAGE_REPLY_EVENT = "organic:jev-stage-reply";
export const JEV_STAGE_CHANGED_EVENT = "organic:jev-stage-changed";

export const JevApprovalDecisionSchema = z
  .object({
    action: z.literal("decide-approval"),
    id: z.string().regex(/^[\w-]{1,128}$/),
    approved: z.boolean(),
    note: z.string().trim().max(2000).optional(),
  })
  .strict();

export type JevApprovalDecision = z.infer<typeof JevApprovalDecisionSchema>;

export type JevApprovalCard = {
  id: string;
  title: string;
  detail: string;
  reason: string;
  estimatedUsd: number | null;
};
