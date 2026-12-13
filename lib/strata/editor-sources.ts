import type { StrataSection, StrataTextSourceNode } from "@/lib/schemas/strata";
import type { StrataNotepadBlock } from "@/lib/strata/notepad-blocks";

import { clientRandomUUID } from "@/lib/client-uuid";
import { STRATA_TEXT_SOURCE_BODY_MAX, STRATA_TEXT_SOURCES_MAX } from "@/lib/schemas/strata";
import {
  blocksToCanonicalMarkdown,
  parseNotepadBlocksByNoteId,
  setNotepadBlocksInContentJson,
} from "@/lib/strata/notepad-blocks";
import {
  buildCorpusFromTextSources,
  parseTextSourcesFromContentJson,
  setTextSourcesInContentJson,
} from "@/lib/strata/text-sources";

export type SourceCollection = {
  nodes: StrataTextSourceNode[];
  blocks: Record<string, StrataNotepadBlock[]>;
};

export function newSource(
  kind: StrataTextSourceNode["kind"],
  title = "",
  body = ""
): StrataTextSourceNode {
  return { id: clientRandomUUID(), kind, title, body, createdAt: new Date().toISOString() };
}

export function readSources(raw: StrataSection): SourceCollection {
  const nodes = parseTextSourcesFromContentJson(raw.contentJson);

  if (!nodes.length && raw.content.trim()) {
    nodes.push(newSource("user_text", "", raw.content));
  }

  return { nodes, blocks: parseNotepadBlocksByNoteId(raw.contentJson) };
}

export function blocksForSource(source: StrataTextSourceNode, collection: SourceCollection) {
  const saved = collection.blocks[source.id];

  // Old imports can have stale note blocks after a plain-text edit.
  if (saved?.length && blocksToCanonicalMarkdown(saved) === source.body.trim()) return saved;

  return [{ id: source.id, type: "text" as const, text: source.body }];
}

export type SourceEdit =
  | { type: "append"; nodes: StrataTextSourceNode[] }
  | { type: "remove"; id: string }
  | { type: "move"; id: string; offset: -1 | 1 }
  | { type: "edit"; source: StrataTextSourceNode; title?: string; blocks?: StrataNotepadBlock[] };

type SourceEditResult = { error: string } | { collection: SourceCollection; raw: StrataSection };

/** Commit the list, editable blocks and model input as one immutable section. */
export function editSources(
  raw: StrataSection,
  current: SourceCollection,
  change: SourceEdit
): SourceEditResult {
  const nodes = current.nodes.slice();
  let blocks = current.blocks;

  if (change.type === "append") {
    nodes.push(...change.nodes);
  } else if (change.type === "edit") {
    const index = nodes.findIndex((node) => node.id === change.source.id);
    const source = nodes[index] ?? change.source;
    const next = { ...source };

    if (change.title !== undefined) next.title = change.title;
    if (change.blocks) {
      if (change.blocks.length > 500)
        return { error: "This note has reached 500 blocks. Start a new note." };
      next.body = blocksToCanonicalMarkdown(change.blocks);
      blocks = { ...blocks, [source.id]: change.blocks };
    }
    nodes[index < 0 ? nodes.length : index] = next;
  } else {
    const index = nodes.findIndex((node) => node.id === change.id);

    if (index < 0) return { error: "This source is no longer on the page." };
    if (change.type === "remove") {
      nodes.splice(index, 1);
      blocks = { ...blocks };
      delete blocks[change.id];
    } else {
      const target = index + change.offset;

      if (target < 0 || target >= nodes.length)
        return { error: "This source cannot move further." };
      [nodes[index], nodes[target]] = [nodes[target]!, nodes[index]!];
    }
  }

  if (nodes.length > STRATA_TEXT_SOURCES_MAX) {
    return { error: `Each page can hold up to ${STRATA_TEXT_SOURCES_MAX} sources.` };
  }
  const content = buildCorpusFromTextSources(nodes);

  // Permit older oversized documents to be shortened.
  if (content.length > STRATA_TEXT_SOURCE_BODY_MAX && content.length >= raw.content.length) {
    return { error: "This page is full. Shorten the sources or move some to another page." };
  }
  const contentJson = setTextSourcesInContentJson(raw.contentJson, nodes);

  return {
    collection: { nodes, blocks },
    raw: { ...raw, content, contentJson: setNotepadBlocksInContentJson(contentJson, blocks) },
  };
}
