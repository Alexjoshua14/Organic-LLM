import type { UIMessage } from "ai";
import type { ChoiceBlock } from "@/lib/schemas/gen-ui/choice";

import { getToolOrDynamicToolName, isToolUIPart } from "ai";
import { z } from "zod";

import { RENDER_GEN_UI_TOOL_NAME } from "@/lib/llm/gen-ui-tool";
import { extractGenUIBlockFromToolOutput, peekGenUIBlockType } from "@/lib/schemas/gen-ui";

const ChoiceReplySchema = z.object({
  messageId: z.string().min(1),
  toolCallId: z.string().min(1),
  selected: z.array(z.number().int().min(0).max(5)).min(1).max(6),
});

export type ChoiceReply = z.infer<typeof ChoiceReplySchema>;
export type ChoiceSource = Omit<ChoiceReply, "selected">;

export function choiceSourceKey(source: ChoiceSource): string {
  return JSON.stringify([source.messageId, source.toolCallId]);
}

/** The user message is the durable receipt. A plain reply closes the preceding choice. */
export function readChoiceThread(messages: readonly UIMessage[]) {
  const replies = new Map<string, readonly number[]>();
  const offered = new Set<string>();
  let activeChoiceKey: string | undefined;

  for (const message of messages) {
    if (message.role === "assistant") {
      for (const part of message.parts) {
        if (!isToolUIPart(part) || part.state !== "output-available") continue;
        if (getToolOrDynamicToolName(part) !== RENDER_GEN_UI_TOOL_NAME) continue;
        if (peekGenUIBlockType(extractGenUIBlockFromToolOutput(part.output)) !== "choice") continue;

        activeChoiceKey = choiceSourceKey({ messageId: message.id, toolCallId: part.toolCallId });
        offered.add(activeChoiceKey);
      }
    } else if (message.role === "user") {
      activeChoiceKey = undefined;
      const metadata = message.metadata as { genUiChoice?: unknown } | undefined;

      if (!metadata?.genUiChoice) continue;

      const reply = ChoiceReplySchema.safeParse(metadata.genUiChoice);

      if (reply.success) {
        const key = choiceSourceKey(reply.data);

        if (offered.has(key) && !replies.has(key)) replies.set(key, reply.data.selected);
      }
    }
  }

  return { activeChoiceKey, replies };
}

export function validateChoiceSelection(block: ChoiceBlock, selected: readonly number[]): boolean {
  return (
    selected.length > 0 &&
    (block.mode === "multiple" || selected.length === 1) &&
    new Set(selected).size === selected.length &&
    selected.every((index) => Number.isInteger(index) && index >= 0 && index < block.options.length)
  );
}
