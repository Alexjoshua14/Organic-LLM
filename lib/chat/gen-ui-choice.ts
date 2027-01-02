import type { UIMessage } from "ai";
import type { ChoiceBlock } from "@/lib/schemas/gen-ui/choice";

import { getToolOrDynamicToolName, isTextUIPart, isToolUIPart } from "ai";
import { z } from "zod";

import { RENDER_GEN_UI_TOOL_NAME } from "@/lib/llm/gen-ui-tool";
import { extractGenUIBlockFromToolOutput, peekGenUIBlockType } from "@/lib/schemas/gen-ui";
import {
  ChoiceBlockSchema,
  choiceReplyText,
  MAX_CHOICE_OPTIONS,
} from "@/lib/schemas/gen-ui/choice";

const ChoiceReplySchema = z.object({
  messageId: z.string().min(1),
  toolCallId: z.string().min(1),
  selected: z
    .array(z.number().int().min(0).max(MAX_CHOICE_OPTIONS))
    .min(1)
    .max(MAX_CHOICE_OPTIONS + 1),
});

export type ChoiceReply = z.infer<typeof ChoiceReplySchema>;
export type ChoiceSource = Omit<ChoiceReply, "selected">;
export type ChoiceSelection = { selected: readonly number[]; otherAnswer?: string };

export function choiceSourceKey(source: ChoiceSource): string {
  return JSON.stringify([source.messageId, source.toolCallId]);
}

type ChoiceOffer = { key: string; block: ChoiceBlock; partIndex: number };

/** Both the collapsed card and server-side actions must match the same last offer. */
function choiceOfferedBy(message: UIMessage): ChoiceOffer | undefined {
  if (message.role !== "assistant" || !Array.isArray(message.parts)) return;

  for (let index = message.parts.length - 1; index >= 0; index--) {
    const part = message.parts[index]!;

    if (!isToolUIPart(part) || part.state !== "output-available") continue;
    if (getToolOrDynamicToolName(part) !== RENDER_GEN_UI_TOOL_NAME) continue;
    const raw = extractGenUIBlockFromToolOutput(part.output);

    if (peekGenUIBlockType(raw) !== "choice") continue;
    const parsed = ChoiceBlockSchema.safeParse(raw);

    if (parsed.success) {
      const key = choiceSourceKey({ messageId: message.id, toolCallId: part.toolCallId });

      return { key, block: parsed.data, partIndex: index };
    }
  }
}

/** Recover only canonical replies whose content the collapsed choice can represent. */
function readChoiceSelection(
  message: UIMessage,
  offered: ChoiceOffer
): ChoiceSelection | undefined {
  const metadata = message.metadata as { genUiChoice?: unknown } | undefined;

  if (message.role !== "user" || !metadata?.genUiChoice) return;
  const reply = ChoiceReplySchema.safeParse(metadata.genUiChoice);

  if (!reply.success || choiceSourceKey(reply.data) !== offered.key) return;
  const { block } = offered;
  const { selected } = reply.data;
  const [part] = message.parts;

  if (message.parts.length !== 1 || !part || !isTextUIPart(part)) return;
  if (!validateChoiceSelection(block, selected)) return;

  const expected = choiceReplyText(block, selected);

  if (!selected.includes(block.options.length)) {
    return part.text === expected ? { selected } : undefined;
  }

  if (!part.text.startsWith(expected)) return;
  const otherAnswer = part.text.slice(expected.length);

  if (!otherAnswer.trim() || /[\r\n]/.test(otherAnswer)) return;
  if (part.text !== choiceReplyText(block, selected, otherAnswer)) return;

  return { selected, otherAnswer };
}

/** Match a current submission without scanning past the previous user turn. A background
 * assistant update keeps the choice open, but a newer offer replaces it. */
export function readSubmittedChoice(message: UIMessage, messages: readonly UIMessage[]) {
  if (message.role !== "user" || !message.id) return;

  for (let index = messages.length - 1; index >= 0; index--) {
    const candidate = messages[index]!;

    // Context can contain both an optimistic save and the incoming copy of this reply.
    if (candidate.role === "user" && candidate.id !== message.id) return;
    const offer = choiceOfferedBy(candidate);

    if (!offer) continue;
    const selection = readChoiceSelection(message, offer);

    if (!selection) return;

    return { offer, selection, messageIndex: index };
  }
}

/** The next user message closes the active choice, with a receipt when submitted from the card. */
export function readChoiceThread(messages: readonly UIMessage[]) {
  const replies = new Map<string, ChoiceSelection>();
  const receiptMessageIds = new Set<string>();
  let activeChoice: ChoiceOffer | undefined;

  for (const message of messages) {
    if (message.role === "assistant") {
      activeChoice = choiceOfferedBy(message) ?? activeChoice;
    } else if (message.role === "user") {
      const offered = activeChoice;

      activeChoice = undefined;
      if (!offered) continue;
      const selection = readChoiceSelection(message, offered);

      if (selection && !replies.has(offered.key)) {
        replies.set(offered.key, selection);
        receiptMessageIds.add(message.id);
      }
    }
  }

  return { activeChoiceKey: activeChoice?.key, replies, receiptMessageIds };
}

export function validateChoiceSelection(block: ChoiceBlock, selected: readonly number[]): boolean {
  // The custom option follows the listed options when the block allows it.
  const optionCount = block.options.length + (block.allowOther ? 1 : 0);

  return (
    selected.length > 0 &&
    (block.mode === "multiple" || selected.length === 1) &&
    new Set(selected).size === selected.length &&
    selected.every((index) => Number.isInteger(index) && index >= 0 && index < optionCount)
  );
}
