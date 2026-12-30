import type { UIMessage } from "ai";
import type { ResolvedWorktableItem } from "../worktable/types";
import type { SubagentMemoryAccess } from "./memory-context";

import {
  contextItemPreview,
  frameContextData,
  readSubagentContext,
  selectContextExcerpt,
  type ContextItemSnapshot,
} from "./context-items";
import {
  isMemoryItem,
  memoryIsCurrent,
  memoryReferenceOnly,
  withoutAssignmentMemories,
} from "./memory-context";

type Attachment = ResolvedWorktableItem | ContextItemSnapshot;

function sourceId(item: Attachment) {
  return typeof item.sourceRef === "string"
    ? /^memory:([^\s:]+)$/i.exec(item.sourceRef.trim())?.[1]
    : undefined;
}

/** One read per batch of references, fenced on both sides. Never fall back to a frozen copy. */
export async function resolveMemoryItems<T extends Attachment>(
  items: T[],
  access?: SubagentMemoryAccess
) {
  const resolved = new Map<T, T>();
  const ids = new Set<string>();

  for (const item of items) {
    if (!isMemoryItem(item)) resolved.set(item, item);
    else {
      const id = sourceId(item);

      if (id) ids.add(id);
    }
  }
  if (!ids.size || !access || !(await memoryIsCurrent(access))) return resolved;
  let current: Map<string, string>;

  try {
    current = await access.read(ids);
  } catch {
    return resolved;
  }
  if (!(await memoryIsCurrent(access))) return resolved;
  for (const item of items) {
    if (!isMemoryItem(item)) continue;
    const id = sourceId(item);
    const text = id ? current.get(id) : undefined;

    if (!text) continue;
    try {
      const excerpt = selectContextExcerpt(text, {
        offset: item.sourceOffset,
        limit: item.sourceLimit,
      });

      resolved.set(item, { ...memoryReferenceOnly(item), ...excerpt });
    } catch {
      // A correction may have made the previously selected range invalid.
    }
  }

  return resolved;
}

/** Previews exist only in the preflight and model requests, never in stored message text. */
export function memoryPreview(items: ContextItemSnapshot[]) {
  const seen = new Set<string>();
  const blocks: string[] = [];

  for (const item of items) {
    if (!isMemoryItem(item) || !item.text || seen.has(item.text)) continue;
    seen.add(item.text);
    blocks.push(
      "[Memory]\n" +
        frameContextData({
          itemId: item.itemId,
          ref: item.sourceRef,
          content: contextItemPreview(item).content,
        })
    );
  }

  return blocks.join("\n\n");
}

export async function resolveAssignmentMemory(
  message: UIMessage,
  access?: SubagentMemoryAccess
): Promise<UIMessage> {
  const safe = withoutAssignmentMemories(message);
  const context = readSubagentContext(message);

  if (!access || !context?.items.some(isMemoryItem)) return safe;
  // Only newly issued reference-only items can be rehydrated by the queued worker.
  const eligible = context.items.filter((item) => !isMemoryItem(item) || item.text === "");
  const resolved = await resolveMemoryItems(eligible, access);
  const items = eligible.map((item) => resolved.get(item)).filter((item) => item !== undefined);
  const preview = memoryPreview(items);

  if (!preview) return safe;

  return {
    ...safe,
    metadata: { ...(safe.metadata as object), subagentContext: { ...context, items } },
    parts: [...safe.parts, { type: "text", text: "\n\n" + preview }],
  };
}
