import type { JevStageToolTrace, JevStageTurnInsight } from "./schema";
import type { StageState } from "@/lib/stage/schema";

import { withoutStageRecall } from "@/lib/stage/knowledge";

export function isSavedMemoryTool(name: string) {
  return ["recall", "recall_memories", "search_memories", "memory_search"].includes(name);
}

function stageRead(name: string) {
  return name === "read_jev_stage" || name === "read_stage";
}

function returnedSavedMemory(tool: JevStageToolTrace) {
  return (
    isSavedMemoryTool(tool.name) ||
    (stageRead(tool.name) && /"kind"\s*:\s*"recall"/.test(tool.output ?? ""))
  );
}

/** Older direct lookups handed a digest to Respond. Tool-call traces may hold
 * both the text and summaries derived from it, even after the widget is gone. */
export function usedSavedMemory(insight: JevStageTurnInsight): boolean {
  if (!insight.trace?.length) return isSavedMemoryTool(insight.selected.kind);

  return insight.trace.some((event) => {
    if (event.kind === "hop.tool") return returnedSavedMemory(event.tool);
    if (event.kind === "hop.step") return event.step.tools.some(returnedSavedMemory);

    return event.kind === "fallback" && isSavedMemoryTool(event.from);
  });
}

/** Never replay a memory lookup or a past read of a potentially stale canvas. */
export function previousToolResults(insights: JevStageTurnInsight[]) {
  return insights
    .slice(-3)
    .filter((insight) => !usedSavedMemory(insight))
    .flatMap((insight) =>
      (insight.trace ?? []).flatMap((event) =>
        event.kind === "hop.tool" &&
        event.tool.ok &&
        event.tool.output &&
        !stageRead(event.tool.name)
          ? [{ tool: event.tool.name, result: event.tool.output.slice(0, 600) }]
          : []
      )
    )
    .slice(-8);
}

/**
 * Jev sees view names and worker goals as choice labels. Legacy generated
 * titles have no reliable link to a source turn. Local navigation still works.
 */
export function jevRoutingHints(
  insights: JevStageTurnInsight[],
  workers: { turnId: string; goal: string }[]
) {
  const blocked = new Set(
    insights.filter(usedSavedMemory).flatMap((turn) => [turn.turnId, ...(turn.specialistIds ?? [])])
  );

  return {
    includeViewHints: blocked.size === 0,
    activeWorkers: workers.filter((worker) => !blocked.has(worker.turnId)),
  };
}

/** Project a prompt without changing the user's own transcript. */
export function jevPromptState(state: StageState, insights: JevStageTurnInsight[]) {
  const stage = withoutStageRecall(state);
  const blocked = new Set(insights.filter(usedSavedMemory).map((turn) => turn.turnId));

  if (!blocked.size) return stage;
  // A truncated transcript can begin with a reply whose parent has fallen out.
  let blockedTurn = true;

  return {
    ...stage,
    summary: "",
    messages: stage.messages.filter((message) => {
      if (message.role === "user") blockedTurn = blocked.has(message.id);

      return !blockedTurn;
    }),
  };
}
