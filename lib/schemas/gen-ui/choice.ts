import { z } from "zod";

import { GEN_UI_VERSION } from "./shared";

export const MAX_CHOICE_OPTIONS = 6;
export const CHOICE_REPLY_PREFIX = "My selection for “";
export const OTHER_CHOICE_LABEL = "Something else";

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
  summaryPrefix: oneLine(72).optional().catch(undefined),
  mode: z.enum(["single", "multiple"]),
  options: z
    .array(ChoiceOptionSchema)
    .min(2)
    .max(MAX_CHOICE_OPTIONS)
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
    ? raw.options.slice(0, MAX_CHOICE_OPTIONS).flatMap((option: unknown) => {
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

export function choiceReplyText(
  block: ChoiceBlock,
  selected: readonly number[],
  otherAnswer = ""
): string {
  const labels = block.options.flatMap((option, index) =>
    selected.includes(index) ? [`- ${choiceOptionText(option)}`] : []
  );

  if (block.allowOther && selected.includes(block.options.length)) {
    labels.push(`- ${OTHER_CHOICE_LABEL}: ${otherAnswer.trim()}`);
  }

  return [`${CHOICE_REPLY_PREFIX}${block.question}”`, "", ...labels].join("\n");
}
