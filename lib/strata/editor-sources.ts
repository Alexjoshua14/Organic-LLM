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
  sourceUrlLine,
  withPageText,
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

/** Sources saved with their own ids. Zero while a page still holds only its original plain text. */
export function storedSourceCount(raw: StrataSection) {
  return parseTextSourcesFromContentJson(raw.contentJson).length;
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
  | {
      type: "edit";
      source: StrataTextSourceNode;
      title?: string;
      blocks?: StrataNotepadBlock[];
      textExtracted?: true;
    };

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
    if (change.textExtracted) next.textExtracted = true;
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

/** Null when the source is gone. */
export type PageTextResult =
  | { error: string }
  | (Exclude<SourceEditResult, { error: string }> & { length: number; cut: boolean })
  | null;

/** Space left for typing after a long text is cut, and the least text worth adding. */
const PAGE_ROOM = 1_000;

/** Puts an extracted page's text in its source, cut to the room this page has. */
export function addPageText(
  raw: StrataSection,
  current: SourceCollection,
  id: string,
  text: string
): PageTextResult {
  const source = current.nodes.find((node) => node.id === id);

  if (!source) return null;
  const add = (part: string) =>
    editSources(raw, current, {
      type: "edit",
      source,
      blocks: withPageText(source, blocksForSource(source, current), part),
      textExtracted: true,
    });
  const full = add(text);

  if (!("error" in full)) return { ...full, length: text.length, cut: false };
  // Measured with the old words kept, which a shorter text may no longer contain.
  const others = buildCorpusFromTextSources(
    current.nodes.map((node) =>
      node.id === id
        ? { ...node, body: `${node.body}\n\n${sourceUrlLine(node.meta?.url)}\n\n` }
        : node
    )
  ).length;
  const room = STRATA_TEXT_SOURCE_BODY_MAX - others - PAGE_ROOM;
  const part = text
    .slice(0, Math.max(0, room))
    .replace(/[\uD800-\uDBFF]$/, "")
    .trimEnd();

  if (part.length < Math.min(PAGE_ROOM, text.length))
    return { error: "There isn’t enough room on this page. Shorten a source, then try again." };
  const result = add(part);

  return "error" in result ? result : { ...result, length: part.length, cut: true };
}
