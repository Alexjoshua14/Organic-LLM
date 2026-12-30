import { z } from "zod";

const label = z.string().min(1).max(512);
const Evidence = z.strictObject({
  id: label,
  revision: z.number().int().nonnegative(),
  source: z.strictObject({
    kind: z.enum(["explicit", "inferred", "legacy"]),
    speaker: z.enum(["user", "assistant", "other", "unknown"]).optional(),
    messageId: label.optional(),
    callId: label.optional(),
    channel: z.string().max(80).optional(),
    threadId: label.optional(),
  }),
  recordedAt: label.optional(),
  validFrom: label.optional(),
  validUntil: label.optional(),
});

export type DreamEvidence = z.infer<typeof Evidence>;
export type DreamMemory = DreamEvidence & {
  ownerId: string;
  status: "active" | "archived" | "erasing" | "erased" | "superseded";
  text: string;
  subject?: string;
  scope?: string;
  attribute?: string;
  kind?: "fact" | "preference" | "idea";
  relatedIds?: readonly string[];
};

export const DreamProposalTypeSchema = z.enum(["stale", "conflict", "duplicate", "consolidation"]);
export type DreamProposalType = z.infer<typeof DreamProposalTypeSchema>;

export const DreamProposalSchema = z
  .strictObject({
    type: DreamProposalTypeSchema,
    memoryIds: z.array(label).min(1).max(2),
    evidence: z.array(Evidence).min(1).max(2),
    subject: label.nullable(),
    scope: label.nullable(),
    reason: label,
    disposition: z.enum(["suggest", "clarify"]),
  })
  .refine(
    ({ memoryIds, evidence, type }) =>
      new Set(memoryIds).size === memoryIds.length &&
      memoryIds.length === evidence.length &&
      (type === "stale") === (memoryIds.length === 1) &&
      memoryIds.every((id, i) => evidence[i]?.id === id),
    "A proposal must cite each source exactly once"
  );
export type DreamProposal = z.infer<typeof DreamProposalSchema>;
export type DreamReview = {
  groupsConsidered: number;
  omittedGroups: number;
  proposals: DreamProposal[];
};
