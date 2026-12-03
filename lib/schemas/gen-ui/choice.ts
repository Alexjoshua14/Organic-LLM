import { z } from "zod";

import { GEN_UI_VERSION } from "./shared";

const oneLine = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[^\r\n]+$/);
const ChoiceOptionSchema = z.object({
  label: oneLine(72),
  detail: oneLine(180).optional(),
});

export const ChoiceBlockSchema = z.object({
  type: z.literal("choice"),
  version: GEN_UI_VERSION,
  question: oneLine(240),
  mode: z.enum(["single", "multiple"]),
  options: z
    .array(ChoiceOptionSchema)
    .min(2)
    .max(6)
    .refine(
      (options) => new Set(options.map(({ label }) => label.toLowerCase())).size === options.length,
      "Choice labels must be distinct"
    ),
  allowOther: z.boolean().optional(),
});

export type ChoiceBlock = z.infer<typeof ChoiceBlockSchema>;

function choiceOptionText({ label, detail }: ChoiceBlock["options"][number]): string {
  return detail ? `${label} — ${detail}` : label;
}

export function choiceBlockToMarkdown(block: ChoiceBlock): string {
  return choiceBlockToMarkdownLoose(block);
}

export function choiceBlockToMarkdownLoose(raw: Record<string, unknown>): string {
  const question = typeof raw.question === "string" ? raw.question : "Choose an option";
  const options = Array.isArray(raw.options)
    ? raw.options.slice(0, 6).flatMap((option: unknown) => {
        const parsed = ChoiceOptionSchema.safeParse(option);

        return parsed.success ? [`- ${choiceOptionText(parsed.data)}`] : [];
      })
    : [];

  return [
    question,
    "",
    ...options,
    "",
    raw.mode === "multiple" ? "Reply with one or more choices." : "Reply with one choice.",
    ...(raw.allowOther === true ? ["You can also write your own reply."] : []),
  ]
    .join("\n")
    .trim();
}

export function choiceReplyText(block: ChoiceBlock, selected: readonly number[]): string {
  const labels = block.options.flatMap((option, index) =>
    selected.includes(index) ? [`- ${choiceOptionText(option)}`] : []
  );

  return [`My selection for “${block.question}”`, "", ...labels].join("\n");
}
