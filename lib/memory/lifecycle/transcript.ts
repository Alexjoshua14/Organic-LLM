import type { UIMessage } from "ai";

// Only narrows permission. Text never authorizes deletion, a settings change or a write.
// Check the whole turn before extraction so a second sentence cannot drop a refusal.
export function declinesMemory(text: string) {
  const normalized = text.normalize("NFKC").replace(/[’‘]/gu, "'").replace(/\s+/gu, " ");

  return (
    /\b(?:don'?t|do not|never) (?:ever )?(?:save|file|memorize|store|record|retain|remember|keep (?:this|that|it)|use (?:my |saved )?memor(?:y|ies))\b/iu.test(
      normalized
    ) ||
    /\b(?:stop (?:saving|remembering|recording|storing)|turn (?:off (?:saved )?memory|(?:saved )?memory off))\b/iu.test(
      normalized
    ) ||
    /(?:^|[.!?,:] )(?:(?:can|could|would) you )?(?:please )?(?:forget|erase|archive|delete)\b/iu.test(
      normalized.trim()
    )
  );
}

export function turnDeclinesMemory(message: UIMessage) {
  return (
    message.role === "user" &&
    declinesMemory(
      message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ")
    )
  );
}

/**
 * Inside the encrypted ui_message only. Always overwrite any caller-supplied
 * value with the permission that admitted this turn, including a refusal.
 * This cannot grant consent. A later projection still needs a current fence.
 */
export function markMemoryAtSave<T extends UIMessage>(message: T, generation: number | undefined) {
  return { ...message, memoryGenerationAtSave: generation ?? null };
}

export function eligibleForProjection(message: UIMessage, generation: number) {
  const captured = (message as UIMessage & { memoryGenerationAtSave?: unknown })
    .memoryGenerationAtSave;

  // Unmarked history predates this check. Once an owner has invalidated memory,
  // a database timestamp alone cannot vouch for a late, older response.
  return captured === generation || (captured === undefined && generation === 0);
}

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
