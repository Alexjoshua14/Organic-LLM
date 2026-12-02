/**
 * Shared center-column view state for Rabbit Hole explorer (desktop + mobile).
 */
export type CenterViewState =
  | { kind: "loading_previous_session" }
  | { kind: "empty" }
  | { kind: "article_loaded"; nodeId: string }
  | { kind: "generating_new_node"; variant: "initial" | "branch" | "article" }
  | { kind: "article_unavailable" }
  | { kind: "loading_source_analysis" }
  | { kind: "viewing_source_analysis"; sourceId: string };

export type RabbitHoleCenterViewInput = {
  loadingPrevious: boolean;
  isAnalyzingSource: boolean;
  selectedSourceId: string | null;
  hasSourceAnalysis: boolean;
  activeNode: { id: string; articleHtml?: string | null; sources?: readonly unknown[] } | null;
  generatingNodeId: string | null;
  /** True when the active node continues an existing path rather than opening the session. */
  isBranch: boolean;
};

export function resolveRabbitHoleCenterView(input: RabbitHoleCenterViewInput): CenterViewState {
  if (input.loadingPrevious) return { kind: "loading_previous_session" };
  if (input.isAnalyzingSource) return { kind: "loading_source_analysis" };

  if (input.selectedSourceId && input.hasSourceAnalysis) {
    return { kind: "viewing_source_analysis", sourceId: input.selectedSourceId };
  }

  const node = input.activeNode;

  if (!node) return { kind: "empty" };
  if (node.articleHtml?.trim()) return { kind: "article_loaded", nodeId: node.id };
  if (input.generatingNodeId !== node.id) return { kind: "article_unavailable" };

  const variant = node.sources?.length ? "article" : input.isBranch ? "branch" : "initial";

  return { kind: "generating_new_node", variant };
}
