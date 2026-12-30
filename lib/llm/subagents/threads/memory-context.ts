import type { UIMessage } from "ai";
import type { ResolvedWorktableItem } from "../worktable/types";
import type { SubagentGoalMessageMetadata, SubagentReplyMessageMetadata } from "./messages";
import type { ContextItemSnapshot } from "./context-items";

import { readSubagentContext } from "./context-snapshot";

import { withoutMemoryCopies } from "@/lib/memory/lifecycle/transcript";

/** Supplied by the server for one owner and the generation admitted by this turn. */
export type SubagentMemoryAccess = {
  generation: number;
  current(): Promise<boolean>;
  read(ids: ReadonlySet<string>): Promise<Map<string, string>>;
};

export async function memoryIsCurrent(access?: SubagentMemoryAccess) {
  if (!access || !Number.isSafeInteger(access.generation) || access.generation < 0) return false;
  try {
    return await access.current();
  } catch {
    return false;
  }
}

type Attachment = ResolvedWorktableItem | ContextItemSnapshot;

export function isMemoryItem(item: Pick<Attachment, "kind" | "sourceRef">) {
  return (
    item.kind === "memory" ||
    (typeof item.sourceRef === "string" && /^\s*memory\s*:/i.test(item.sourceRef))
  );
}

/** Persist references only, including in the worktable and paging metadata. */
export function memoryReferenceOnly<T extends Attachment>(item: T): T {
  if (!isMemoryItem(item)) return item;

  return { ...item, kind: "memory", label: "Saved memory", text: "" };
}

/** Older child threads may contain a rendered memory *and* a second copy for paging. */
export function withoutAssignmentMemories(message: UIMessage): UIMessage {
  const safe = withoutMemoryCopies(message);
  const reply = safe.metadata as SubagentReplyMessageMetadata | undefined;

  // A resume reconstructs only allowed tool results in the message parts.
  // Generic history and summary callers never need the saved tool payload.
  if (reply?.source === "subagent-worker" && reply.work) {
    const metadata = { ...reply };

    delete metadata.work;

    return { ...safe, metadata };
  }
  const metadata = safe.metadata as SubagentGoalMessageMetadata | undefined;

  if (!metadata || (metadata.source !== "orchestrator" && !metadata.subagentContext)) return safe;
  const context = readSubagentContext(safe);
  const hasCopies =
    (metadata.subagentContext !== undefined && !context) ||
    context?.items.some((item) => isMemoryItem(item) && item.text) ||
    !Array.isArray(safe.parts) ||
    safe.parts.some(
      (part) =>
        part.type === "text" && /(?:^|\n)\[Memory(?:\]| ·)|"ref"\s*:\s*"memory:/i.test(part.text)
    );

  if (!hasCopies && !context?.items.some(isMemoryItem)) return safe;
  const info = { ...metadata };

  delete info.subagentContext;

  return {
    ...safe,
    metadata: {
      ...info,
      ...(context
        ? {
            subagentContext: {
              ...context,
              items: context.items.filter((item) => !isMemoryItem(item)),
            },
          }
        : {}),
    },
    parts: hasCopies
      ? [
          {
            type: "text",
            text:
              typeof metadata.brief === "string" && metadata.brief.trim()
                ? metadata.brief
                : "Earlier assignment context unavailable.",
          },
        ]
      : safe.parts,
  };
}

/** A resumed worker can keep pages only when its own frozen item ID proves a non-memory origin. */
export function reusablePageIds(assignment: UIMessage) {
  const items = readSubagentContext(assignment)?.items ?? [];

  return new Set(items.filter((item) => !isMemoryItem(item)).map((item) => item.itemId));
}

export function knownPage(input: unknown, ids: ReadonlySet<string>) {
  const id = (input as { itemId?: unknown } | null)?.itemId;

  return typeof id === "string" && ids.has(id);
}

export function workerHistoryWithoutMemory(history: UIMessage[], assignment: UIMessage) {
  const allowed = reusablePageIds(assignment);

  return history.map((message) => {
    const clean = withoutAssignmentMemories(message);

    if (!allowed.size || message.role !== "assistant" || clean === message) return clean;
    const kept = new Set(clean.parts);
    const parts = message.parts.filter(
      (part) =>
        kept.has(part) ||
        ((part.type === "tool-read_context_item" ||
          (part.type === "dynamic-tool" && part.toolName === "read_context_item")) &&
          knownPage(part.input, allowed))
    );

    return { ...clean, parts };
  });
}
