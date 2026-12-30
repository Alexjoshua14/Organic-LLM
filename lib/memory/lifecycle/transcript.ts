import type { UIMessage } from "ai";

const memoryTools = new Set([
  "context_lookup",
  "read_context_item",
  "resolve_thread_reference",
  "worktable",
  "search_memories",
  "list_recent_memories",
  "show_memories",
  "memory_search",
  "commit_memory",
  "propose_memory",
  "link_memories",
  "flag_for_review",
  "flag_for_followup",
]);

export function isMemoryTool(name: string) {
  return memoryTools.has(name);
}

/**
 * Memory belongs to the current turn. Never let an old activation, read result or
 * commit receipt become an unversioned second source. Keep the user's visible
 * conversation and unrelated tool parts. Applied on ingress, storage and replay.
 */
export function withoutMemoryCopies<T extends UIMessage>(message: T): T {
  if (!Array.isArray(message.parts)) return message;
  const parts = message.parts.filter((part) => {
    if (
      part.type === "data-activated-memories" ||
      part.type === "data-memoryCommitted" ||
      part.type === "data-mem0-get" ||
      part.type === "data-mem0-update" ||
      part.type === "data-memoryCommitFailed"
    )
      return false;
    // Pre-v5 stored messages used either a nested invocation or a flat toolName.
    if (
      part.type === "tool-invocation" ||
      part.type === "tool-call" ||
      part.type === "tool-result"
    ) {
      const legacy = part as { toolName?: string; toolInvocation?: { toolName?: string } };

      return (
        !isMemoryTool(legacy.toolName ?? "") && !isMemoryTool(legacy.toolInvocation?.toolName ?? "")
      );
    }
    const name =
      part.type === "dynamic-tool"
        ? part.toolName
        : part.type.startsWith("tool-")
          ? part.type.slice(5)
          : "";

    return !isMemoryTool(name);
  });

  return parts.length === message.parts.length ? message : { ...message, parts };
}
