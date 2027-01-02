import type { MemoryItemType } from "@/lib/schemas/memory";

import { formatMemoryEvidence, MEMORY_EVIDENCE_GUIDANCE } from "@/lib/memory/memory-relevance";

export function formatMemoriesBlock(memories: MemoryItemType[], maxItems = 40): string {
  if (!memories.length) return "No relevant stored memories found.";

  const evidence = memories
    .slice(0, maxItems)
    .map((memory, index) => {
      const score = typeof memory.score === "number" ? memory.score.toFixed(3) : "unscored";

      return `[Evidence ${index + 1} | id=${memory.id} | score=${score}]
"""
${formatMemoryEvidence(memory)}
"""`;
    })
    .join("\n\n");

  return memories.some((m) => m.metadata?.provenance)
    ? MEMORY_EVIDENCE_GUIDANCE + "\n" + evidence
    : evidence;
}
