import type { UIMessage } from "ai";
import type { SubagentContext } from "./context-items";

import { WORKTABLE_LIMITS } from "../worktable/types";

/** Keep history validation independent of the model tokenizer and tool implementations. */
export function readSubagentContext(message: UIMessage): SubagentContext | undefined {
  const context = (message.metadata as { subagentContext?: SubagentContext } | undefined)
    ?.subagentContext;

  if (
    context?.version !== 1 ||
    !Array.isArray(context.items) ||
    !Array.isArray(context.history?.messageIds) ||
    context.history.messageIds.length > 30 ||
    !["continue", "fresh", "selected"].includes(context.history.mode) ||
    context.history.messageIds.some((id) => typeof id !== "string" || id.length > 128) ||
    context.items.length > WORKTABLE_LIMITS.itemsPerBundle * (WORKTABLE_LIMITS.bundles + 1) ||
    context.items.some(
      (item) =>
        !item ||
        typeof item.itemId !== "string" ||
        item.itemId.length > 128 ||
        typeof item.text !== "string" ||
        item.text.length > WORKTABLE_LIMITS.sourceChars
    ) ||
    new Set(context.items.map((item) => item.itemId)).size !== context.items.length
  )
    return undefined;

  return context.items.reduce((sum, item) => sum + item.text.length, 0) <=
    WORKTABLE_LIMITS.dispatchSourceChars
    ? context
    : undefined;
}
