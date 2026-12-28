import { describe, expect, test } from "bun:test";

import { augmentUserMessageWithDiagramLinks } from "@/lib/mermaid/augment-message";
import {
  buildNodeNeighborhood,
  extractMermaidNodeIds,
  extractNodeLabel,
  formatDiagramNodeContext,
  readRenderedNodeId,
  validateSharedNodeIds,
} from "@/lib/mermaid/node-graph";

describe("extractMermaidNodeIds", () => {
  test("collects flowchart node and edge ids", () => {
    const source = ['flowchart TD', '  A["Start"] --> B["End"]'].join("\n");
    const ids = extractMermaidNodeIds(source);

    expect(ids).toContain("A");
    expect(ids).toContain("B");
  });
});

describe("extractNodeLabel", () => {
  test("does not take the start marker on the next line as a name", () => {
    const source = "stateDiagram-v2\n  Triaged --> InProgress\n  [*] --> Triaged";

    expect(extractNodeLabel(source, "InProgress")).toBe("InProgress");
    expect(extractNodeLabel("stateDiagram-v2\n  A --> B\n  B --> [*]", "B")).toBe("B");
  });

  test("reads state aliases and descriptions", () => {
    const source = [
      "stateDiagram-v2",
      '  state "In Progress" as InProgress',
      "  Review : Waiting for review",
      "  InProgress --> Review : ready",
    ].join("\n");

    expect(extractNodeLabel(source, "InProgress")).toBe("In Progress");
    expect(extractNodeLabel(source, "Review")).toBe("Waiting for review");
    expect(extractMermaidNodeIds(source)).not.toContain("state");
    expect(buildNodeNeighborhood(source, "Review").neighbors).toEqual([
      { id: "InProgress", label: "In Progress" },
    ]);
  });

  test("reads every flowchart bracket shape and hyphenated ids", () => {
    const source =
      'flowchart TD\n  my-node["In Progress"] --> B(Round) --> C{Pick one}\n  C --> node\n  C --> D[("Store")]\n  E["see F (old)"] --> F[Real]';

    expect(extractNodeLabel(source, "my-node")).toBe("In Progress");
    expect(extractNodeLabel(source, "node")).toBe("node");
    expect(extractNodeLabel(source, "B")).toBe("Round");
    expect(extractNodeLabel(source, "C")).toBe("Pick one");
    expect(extractNodeLabel(source, "D")).toBe("Store");
    expect(extractNodeLabel(source, "F")).toBe("Real");
  });

  test("does not read a class or entity body as a name", () => {
    expect(extractNodeLabel("classDiagram\n  class Duck { +quack() }", "Duck")).toBe("Duck");
    expect(extractNodeLabel("classDiagram\n  Duck : +int age", "Duck")).toBe("Duck");
  });
});

describe("readRenderedNodeId", () => {
  // Ids as Mermaid 11 writes them into the SVG.
  test.each([
    ["mermaid-r1-1-state-InProgress-2", "InProgress"],
    ["mermaid-r1-1-state-root_start-1", "root_start"],
    ["mermaid-r1-1-flowchart-my-node-0", "my-node"],
    ["mermaid-r1-1-flowchart-D-1-4", "D-1"],
    ["flowchart-A-0", "A"],
    ["mermaid-r1-1-classId-Duck-1", "Duck"],
    ["mermaid-r1-1-entity-ORDER-0", "ORDER"],
    ["mermaid-r1-1-node_0", "node_0"],
  ])("%s → %s", (svgId, nodeId) => {
    expect(readRenderedNodeId(svgId)).toBe(nodeId);
  });
});

describe("validateSharedNodeIds", () => {
  test("returns null when overview ids are subset of detailed", () => {
    const overview = "flowchart TD\n  A --> B";
    const detailed = "flowchart TD\n  A --> B\n  B --> C";

    expect(validateSharedNodeIds(overview, detailed)).toBeNull();
  });

  test("reports overview ids missing from detailed", () => {
    const overview = "flowchart TD\n  A --> X";
    const detailed = "flowchart TD\n  A --> B";

    expect(validateSharedNodeIds(overview, detailed)).toMatch(/X/);
  });
});

describe("buildNodeNeighborhood", () => {
  test("returns neighbors and edges for a focus node", () => {
    const source = [
      "flowchart TD",
      '  A["Alpha"] -->|yes| B["Beta"]',
      '  B --> C["Gamma"]',
    ].join("\n");

    const hood = buildNodeNeighborhood(source, "B");

    expect(hood.neighbors.map((n) => n.id).sort()).toEqual(["A", "C"]);
    expect(hood.edges.length).toBeGreaterThanOrEqual(2);
  });
});

describe("formatDiagramNodeContext", () => {
  test("includes focus label and neighbors, not full source", () => {
    const text = formatDiagramNodeContext({
      label: "Beta",
      title: "Flow",
      density: "overview",
      neighborhood: {
        neighbors: [{ id: "A", label: "Alpha" }],
        edges: [{ from: "A", to: "B", label: "yes" }],
      },
    });

    expect(text).toContain("Focus node: Beta");
    expect(text).toContain("Alpha");
    expect(text).not.toContain("flowchart");
  });
});

describe("augmentUserMessageWithDiagramLinks", () => {
  test("prepends context to the first text part", () => {
    const message = {
      id: "m1",
      role: "user" as const,
      parts: [{ type: "text" as const, text: "Why does this branch matter?" }],
    };

    const augmented = augmentUserMessageWithDiagramLinks(message, [
      {
        id: "l1",
        diagramId: "d1",
        nodeId: "B",
        label: "Beta",
        neighborhood: { neighbors: [], edges: [] },
      },
    ]);

    const text = augmented.parts.find((p) => p.type === "text");

    expect(text?.type).toBe("text");
    if (text?.type === "text") {
      expect(text.text).toContain("[Diagram node context]");
      expect(text.text).toContain("Why does this branch matter?");
    }
  });
});
