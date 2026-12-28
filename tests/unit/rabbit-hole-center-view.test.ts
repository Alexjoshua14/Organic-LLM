import { describe, expect, test } from "bun:test";

import { resolveRabbitHoleCenterView } from "@/lib/rabbit-holes/centerViewState";

const base = {
  loadingPrevious: false,
  isAnalyzingSource: false,
  selectedSourceId: null,
  hasSourceAnalysis: false,
  generatingNodeId: null,
  isBranch: false,
};

describe("resolveRabbitHoleCenterView", () => {
  test("shows exploration progress for a root node still gathering sources", () => {
    expect(
      resolveRabbitHoleCenterView({
        ...base,
        generatingNodeId: "node-1",
        activeNode: { id: "node-1", articleHtml: "" },
      })
    ).toEqual({ kind: "generating_new_node", variant: "initial" });
  });

  test("uses the branch loader when the empty node is not the root", () => {
    expect(
      resolveRabbitHoleCenterView({
        ...base,
        generatingNodeId: "node-2",
        isBranch: true,
        activeNode: { id: "node-2", articleHtml: null },
      })
    ).toEqual({ kind: "generating_new_node", variant: "branch" });
  });

  test("shows article progress when the generating node already has sources", () => {
    expect(
      resolveRabbitHoleCenterView({
        ...base,
        generatingNodeId: "node-1",
        activeNode: { id: "node-1", articleHtml: "", sources: [{}] },
      })
    ).toEqual({ kind: "generating_new_node", variant: "article" });
  });

  test("shows an interrupted article when a saved node has sources but no worker", () => {
    expect(
      resolveRabbitHoleCenterView({
        ...base,
        activeNode: { id: "node-1", articleHtml: " ", sources: [{}] },
      })
    ).toEqual({ kind: "article_unavailable" });
  });

  test("does not show progress for an unfinished article when another node is generating", () => {
    expect(
      resolveRabbitHoleCenterView({
        ...base,
        generatingNodeId: "node-2",
        activeNode: { id: "node-1", articleHtml: "" },
      })
    ).toEqual({ kind: "article_unavailable" });
  });

  test("loads the article only when html is present", () => {
    expect(
      resolveRabbitHoleCenterView({
        ...base,
        generatingNodeId: "node-1",
        activeNode: { id: "node-1", articleHtml: "<p>Ready</p>" },
      })
    ).toEqual({ kind: "article_loaded", nodeId: "node-1" });
  });

  test("shows the saved session loader while opening a different rabbit hole", () => {
    expect(
      resolveRabbitHoleCenterView({
        ...base,
        loadingPrevious: true,
        generatingNodeId: "node-1",
        activeNode: { id: "node-1", articleHtml: "" },
      })
    ).toEqual({ kind: "loading_previous_session" });
  });

  test("stays empty when nothing is selected", () => {
    expect(resolveRabbitHoleCenterView({ ...base, activeNode: null })).toEqual({ kind: "empty" });
  });
});
