import { z } from "zod";

import { BlockPatch, NewBlock } from "./blocks";

import { STRATA_TEXT_SOURCES_MAX } from "@/lib/schemas/strata";

const identity = {
  pageId: z.uuid(),
  revision: z
    .number()
    .int()
    .nonnegative()
    .describe("Revision from the last read or verified write."),
};
const idempotencyKey = z
  .string()
  .trim()
  .min(1)
  .max(128)
  .optional()
  .describe("Omit for one entry per title. If supplied, reuse the same key on every retry.");

export const CreatePage = z.strictObject({
  title: z.string().trim().min(1).max(255),
  blocks: z.array(NewBlock).max(STRATA_TEXT_SOURCES_MAX).optional(),
  idempotencyKey,
});
export const AppendBlock = z.strictObject({ ...identity, block: NewBlock, idempotencyKey });
export const UpdateBlock = z.strictObject({ ...identity, blockId: z.uuid(), patch: BlockPatch });

// Revalidate proposals loaded from the thread with the same schemas as fresh tool calls.
export const ProposedWrite = z.discriminatedUnion("name", [
  z.object({ name: z.literal("create_strata_page"), input: CreatePage }),
  z.object({ name: z.literal("append_strata_block"), input: AppendBlock }),
  z.object({ name: z.literal("update_strata_block"), input: UpdateBlock }),
]);
export type ProposedWrite = z.infer<typeof ProposedWrite>;

export function approvalLabel(write: ProposedWrite) {
  if (write.name === "append_strata_block") return "Append Strata block";
  if (write.name === "update_strata_block") return "Update Strata block";
  const count = write.input.blocks?.length ?? 0;

  if (!count) return "Create Strata page";
  if (count === 1) return "Create page with 1 block";

  return `Create page with all ${count} blocks`;
}
