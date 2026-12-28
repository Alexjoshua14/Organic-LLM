import type { DiagramNodeNeighborhood } from "@/lib/mermaid/types";

/** Flowchart / state node id patterns: `NodeId["label"]` or bare `NodeId`. */
const FLOW_NODE_RE =
  /^\s*([A-Za-z_][\w-]*)\s*(?:\[[^\]]*\]|\([^)]*\)|\{\{[^}]*\}\}|\([^)]*\)|\(\[[^\]]*\]\))?/;

const EDGE_RE =
  /^\s*([A-Za-z_][\w-]*)(?:\[[^\]]*\]|\([^)]*\)|\{\{[^}]*\}\}|\(\[[^\]]*\]\))?\s*(?:-->|---|-.->|==>|--o|--x|~~~)\s*(?:\|[^|]*\|\s*)?([A-Za-z_][\w-]*)(?:\[[^\]]*\]|\([^)]*\)|\{\{[^}]*\}\}|\(\[[^\]]*\]\))?/;

const PARTICIPANT_RE = /^\s*participant\s+([A-Za-z_][\w-]*)/i;

const STATE_ALIAS_RE = /^state\s+"[^"]+"\s+as\s+([A-Za-z_][\w-]*)/;

const STATE_TRANSITION_RE = /^\s*([A-Za-z_][\w-]*)\s*-->\s*([A-Za-z_][\w-]*)/;

/** Extract node/participant IDs from Mermaid source (best-effort). */
export function extractMermaidNodeIds(source: string): string[] {
  const ids = new Set<string>();

  for (const rawLine of source.split("\n")) {
    const line = rawLine.trim();

    if (!line || line.startsWith("%%") || line.startsWith("subgraph") || line === "end") {
      continue;
    }

    const participant = line.match(PARTICIPANT_RE);

    if (participant?.[1]) {
      ids.add(participant[1]);
      continue;
    }

    const alias = line.match(STATE_ALIAS_RE);

    if (alias?.[1]) {
      ids.add(alias[1]);
      continue;
    }

    const edge = line.match(EDGE_RE) ?? line.match(STATE_TRANSITION_RE);

    if (edge?.[1]) ids.add(edge[1]);
    if (edge?.[2]) ids.add(edge[2]);

    const node = line.match(FLOW_NODE_RE);

    if (
      node?.[1] &&
      !["flowchart", "graph", "stateDiagram-v2", "sequenceDiagram"].includes(node[1])
    ) {
      ids.add(node[1]);
    }
  }

  return [...ids];
}

/**
 * Name for a node, read from the source: a shape label (`Id["Name"]`), a state alias
 * (`state "Name" as Id`) or a state description (`Id : Name`). Falls back to the id.
 * Matches one line at a time, so the `[*]` start marker on the next line is never a label.
 */
export function extractNodeLabel(source: string, nodeId: string): string {
  const id = escapeRegExp(nodeId);
  const isState = /^\s*stateDiagram/m.test(source);
  const isFlow = /^\s*(?:flowchart|graph)\b/m.test(source);
  // Round and curly brackets only hold labels in flowcharts; elsewhere they open a body.
  const open = isFlow ? "[\\[({]{1,3}" : "\\[";
  const shape = new RegExp(
    `(?<![\\w-])${id}[ \\t]*${open}[/\\\\]?\\s*(?:"([^"]+)"|([^"\\])}]+?))\\s*[/\\\\]?[\\])}]`,
    "g"
  );
  const alias = new RegExp(`^state\\s+"([^"]+)"\\s+as\\s+${id}(?![\\w-])`);
  const description = new RegExp(`^${id}\\s*:(?!::)\\s*(\\S.*)$`);

  for (const rawLine of source.split("\n")) {
    const line = rawLine.trim();

    if (!line || line.startsWith("%%")) continue;

    if (isState) {
      const named = (line.match(alias) ?? line.match(description))?.[1].trim();

      if (named) return named;
    }

    for (const match of line.matchAll(shape)) {
      const insideQuotes = line.slice(0, match.index).split('"').length % 2 === 0;
      const label = (match[1] ?? match[2]).trim();

      if (!insideQuotes && label && label !== "*") return label;
    }
  }

  return nodeId;
}

const RENDERED_ID_RE = /^(?:.*?-)?(flowchart|state|classId|entity)-(.+)-\d+$/;

/** The source id behind a node Mermaid drew, e.g. `mermaid-r1-2-flowchart-my-node-0` → `my-node`. */
export function readRenderedNodeId(svgId: string): string {
  return svgId.match(RENDERED_ID_RE)?.[2] ?? svgId.replace(/-\d+$/, "").split("-").pop() ?? "";
}

/** The name a reader sees on a drawn node, falling back to its name in the source. */
export function readRenderedNodeLabel(node: Element, source: string, nodeId: string): string {
  const kind = node.id.match(RENDERED_ID_RE)?.[1];

  // Class and entity boxes also list their members, so their text is not a name.
  if (kind !== "classId" && kind !== "entity") {
    // Wrapped lines are separate rows with no space between them.
    const rows = [...node.querySelectorAll("tspan.text-outer-tspan")];
    const drawn = (rows.length > 0 ? rows : [node])
      .map((row) => row.textContent ?? "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

    if (drawn) return drawn;
    if (kind === "state" && nodeId.endsWith("_start")) return "Start";
    if (kind === "state" && nodeId.endsWith("_end")) return "End";
  }

  return extractNodeLabel(source, nodeId);
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** IDs present in overview must be a subset of detailed when both are provided. */
export function validateSharedNodeIds(overviewCode: string, detailedCode: string): string | null {
  const overviewIds = new Set(extractMermaidNodeIds(overviewCode));
  const detailedIds = new Set(extractMermaidNodeIds(detailedCode));

  if (overviewIds.size === 0 || detailedIds.size === 0) return null;

  const missing: string[] = [];

  for (const id of overviewIds) {
    if (!detailedIds.has(id)) missing.push(id);
  }

  if (missing.length === 0) return null;

  return `Overview nodes missing from detailed rendering: ${missing.join(", ")}`;
}

/** Immediate neighbors and connecting edges for a node. */
export function buildNodeNeighborhood(source: string, nodeId: string): DiagramNodeNeighborhood {
  const edges: DiagramNodeNeighborhood["edges"] = [];
  const neighborIds = new Set<string>();

  for (const rawLine of source.split("\n")) {
    const line = rawLine.trim();

    const edgeMatch =
      line.match(
        new RegExp(
          `^(${escapeRegExp(nodeId)})(?:\\[[^\\]]*\\]|\\([^)]*\\))?\\s*(?:-->|---|-.->|==>|--o|--x|~~~)\\s*(?:\\|([^|]*)\\|\\s*)?([A-Za-z_][\\w-]*)(?:\\[[^\\]]*\\]|\\([^)]*\\))?`,
          "i"
        )
      ) ??
      line.match(
        new RegExp(
          `^([A-Za-z_][\\w-]*)(?:\\[[^\\]]*\\]|\\([^)]*\\))?\\s*(?:-->|---|-.->|==>|--o|--x|~~~)\\s*(?:\\|([^|]*)\\|\\s*)?(${escapeRegExp(nodeId)})(?:\\[[^\\]]*\\]|\\([^)]*\\))?`,
          "i"
        )
      );

    if (edgeMatch) {
      const from = edgeMatch[1];
      const to = edgeMatch[3];
      const label = edgeMatch[2]?.trim() || undefined;

      edges.push({ from, to, label });
      if (from !== nodeId) neighborIds.add(from);
      if (to !== nodeId) neighborIds.add(to);
    }
  }

  const neighbors = [...neighborIds].map((id) => ({
    id,
    label: extractNodeLabel(source, id),
  }));

  return { edges, neighbors };
}

/** Compact context block for the model when a node is linked in the composer. */
export function formatDiagramNodeContext(link: {
  label: string;
  title?: string;
  density?: string;
  neighborhood: DiagramNodeNeighborhood;
}): string {
  const lines = [
    "[Diagram node context]",
    link.title ? `Diagram: ${link.title}` : undefined,
    link.density ? `Density: ${link.density}` : undefined,
    `Focus node: ${link.label}`,
  ].filter(Boolean) as string[];

  if (link.neighborhood.neighbors.length > 0) {
    lines.push("Neighbors:", ...link.neighborhood.neighbors.map((n) => `- ${n.label} (${n.id})`));
  }

  if (link.neighborhood.edges.length > 0) {
    lines.push(
      "Edges:",
      ...link.neighborhood.edges.map((e) => {
        const lbl = e.label ? ` "${e.label}"` : "";

        return `- ${e.from} -->${lbl} ${e.to}`;
      })
    );
  }

  return lines.join("\n");
}
