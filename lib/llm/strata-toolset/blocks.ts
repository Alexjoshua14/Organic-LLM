import type { StrataSection, StrataTextSourceNode } from "@/lib/schemas/strata";
import type { SourceCollection } from "@/lib/strata/editor-sources";
import type { StrataNotepadBlock } from "@/lib/strata/notepad-blocks";

import { v5 as uuid } from "uuid";
import { z } from "zod";

import {
  STRATA_TEXT_SOURCE_BODY_MAX,
  STRATA_TEXT_SOURCES_MAX,
  StrataTextSourceNodeSchema,
} from "@/lib/schemas/strata";
import { blocksForSource, editSources } from "@/lib/strata/editor-sources";
import {
  blocksToCanonicalMarkdown,
  STRATA_NOTEPAD_BLOCKS_CONTENT_JSON_KEY,
  StrataNotepadBlockSchema,
} from "@/lib/strata/notepad-blocks";

/** Only a block boundary can introduce a field. Prompt text may itself contain any headings. */
const labels = {
  essence: "Essence",
  deployedUrl: "Deployed URL",
  buildPrompt: "Build prompt",
  knownIssues: "Known issues",
};

type Field = keyof typeof labels;
const fields = Object.keys(labels) as Field[];

const text = z.string().max(STRATA_TEXT_SOURCE_BODY_MAX);
const title = z.string().trim().min(1).max(512);
const parts = {
  body: text.optional().describe("Plain note text, instead of the four structured fields."),
  essence: text.optional(),
  deployedUrl: z.union([z.literal(""), z.url({ protocol: /^https?$/ }).max(2048)]).optional(),
  buildPrompt: text.optional().describe("Verbatim, including newlines and whitespace."),
  buildPromptFromMessage: z
    .boolean()
    .optional()
    .describe(
      "True instead of buildPrompt to copy the exact text between a single <build_prompt> and </build_prompt> in this user message."
    ),
  knownIssues: text.optional().describe("Issues, bugs and gaps."),
};

export const NewBlock = z.strictObject({ title, ...parts });
export const BlockPatch = z.strictObject({ title: title.optional(), ...parts });
export type NewBlock = z.infer<typeof NewBlock>;
export type BlockPatch = z.infer<typeof BlockPatch>;

export class BlockError extends Error {}

/** Avoid round-tripping a long prompt through model output. Delimiters must be unambiguous. */
export function resolvePrompt<T extends BlockPatch>(input: T, message?: string): T {
  if (!input.buildPromptFromMessage) return input;
  const parts = message?.split(/<\/?build_prompt>/);

  if (
    input.buildPrompt !== undefined ||
    !message ||
    parts?.length !== 3 ||
    message.indexOf("<build_prompt>") < 0 ||
    message.indexOf("</build_prompt>") < message.indexOf("<build_prompt>")
  ) {
    throw new BlockError(
      "Supply just one <build_prompt>…</build_prompt> pair in the user message, or pass buildPrompt directly."
    );
  }

  if (parts[1]!.length > STRATA_TEXT_SOURCE_BODY_MAX)
    throw new BlockError("The marked prompt exceeds the Strata page limit.");

  return { ...input, buildPrompt: parts[1] };
}

/** A reproducible UUID for a retry or an old page with plain text but no source ID yet. */
export function stableId(...parts: string[]) {
  return uuid(JSON.stringify(["strata", ...parts]), uuid.URL);
}

const sources = z.array(StrataTextSourceNodeSchema).max(STRATA_TEXT_SOURCES_MAX);
const notes = z.record(z.uuid(), z.array(StrataNotepadBlockSchema).max(500));

/** The editor can skip invalid sources. A server edit must never discard them or unknown metadata. */
export function collectionFor(pageId: string, raw: StrataSection): SourceCollection {
  const nodes = raw.contentJson?.textSources ?? [];
  const blocks = raw.contentJson?.[STRATA_NOTEPAD_BLOCKS_CONTENT_JSON_KEY] ?? {};

  if (!sources.safeParse(nodes).success || !notes.safeParse(blocks).success) {
    throw new BlockError(
      "This page has unsupported source data. Open it in Strata before editing."
    );
  }
  const collection = { nodes, blocks } as SourceCollection;

  if (new Set(collection.nodes.map((n) => n.id)).size !== collection.nodes.length)
    throw new BlockError("This page has ambiguous source IDs. Open it in Strata.");
  if (!collection.nodes.length && raw.content.trim()) {
    collection.nodes = [
      {
        id: stableId("legacy", pageId),
        kind: "user_text",
        title: "",
        body: raw.content,
        createdAt: new Date().toISOString(),
      },
    ];
  }

  return collection;
}

function prefix(field: Field) {
  return "## " + labels[field] + "\n";
}

function structuredFields(blocks: StrataNotepadBlock[]) {
  const parts = new Map<Field, number>();

  for (const [index, block] of blocks.entries()) {
    if (block.type !== "text") continue;
    const field = fields.find((key) => block.text.startsWith(prefix(key)));

    if (!field) continue;
    if (parts.has(field)) return null;
    parts.set(field, index);
  }

  return parts.size === fields.length ? parts : null;
}

export function readBlock(source: StrataTextSourceNode, collection: SourceCollection) {
  const blocks = blocksForSource(source, collection);
  const indices = structuredFields(blocks);
  const base = { blockId: source.id, title: source.title, kind: source.kind };

  if (!indices) {
    const only = blocks.length === 1 ? blocks[0] : undefined;

    return { ...base, body: only?.type === "text" ? only.text : source.body };
  }
  const values = {} as Record<Field, string>;

  for (const [key, index] of indices) {
    const block = blocks[index]!;

    if (block.type === "text") values[key] = block.text.slice(prefix(key).length);
  }

  return { ...base, ...values };
}

function validateFields(input: BlockPatch) {
  if (input.body !== undefined && fields.some((key) => input[key] !== undefined))
    throw new BlockError("Choose plain body or structured fields, not both.");
}

export function newSourceBlock(id: string, input: NewBlock) {
  validateFields(input);
  const blocks =
    input.body !== undefined
      ? [{ type: "text" as const, id: stableId(id, "body"), text: input.body }]
      : fields.map((field) => ({
          type: "text" as const,
          id: stableId(id, field),
          text: prefix(field) + (input[field] ?? ""),
        }));

  const node: StrataTextSourceNode = {
    id,
    title: input.title,
    kind: "user_text",
    body: blocksToCanonicalMarkdown(blocks),
    createdAt: new Date().toISOString(),
  };

  return { node, blocks };
}

export type Addition = ReturnType<typeof newSourceBlock>;

export function appendBlocks(raw: StrataSection, current: SourceCollection, additions: Addition[]) {
  const blocks = { ...current.blocks };

  for (const { node, blocks: parts } of additions) {
    if (blocks[node.id] || current.nodes.some((n) => n.id === node.id))
      throw new BlockError("That block already exists. Read it before making another change.");
    blocks[node.id] = parts;
  }
  const result = editSources(
    raw,
    { ...current, blocks },
    {
      type: "append",
      nodes: additions.map(({ node }) => node),
    }
  );

  if ("error" in result) throw new BlockError(result.error);

  return result.raw;
}

export function patchBlock(
  raw: StrataSection,
  current: SourceCollection,
  blockId: string,
  patch: BlockPatch
) {
  const source = current.nodes.find((node) => node.id === blockId);

  if (!source) throw new BlockError("Source block not found on this page.");
  validateFields(patch);
  const changed = fields.filter((key) => patch[key] !== undefined);
  let blocks: StrataNotepadBlock[] | undefined;

  if (patch.body !== undefined || changed.length) {
    if (source.richKind || source.yjsSnapshotVersion !== undefined)
      throw new BlockError("Open this collaborative note in Strata to change its content.");
    const existing = blocksForSource(source, current);

    if (current.blocks[blockId]?.length && existing !== current.blocks[blockId])
      throw new BlockError("This note's editor blocks are out of sync. Open it in Strata.");
    if (patch.body !== undefined) {
      const only = existing[0];

      if (existing.length !== 1 || only?.type !== "text")
        throw new BlockError("A plain body cannot replace a note with multiple parts or links.");
      blocks = [{ ...only, text: patch.body }];
    } else {
      const indices = structuredFields(existing);

      if (!indices) throw new BlockError("This note has no unambiguous structured fields.");
      blocks = existing.slice();
      for (const key of changed) {
        const index = indices.get(key)!;
        const block = blocks[index]!;

        if (block.type === "text") blocks[index] = { ...block, text: prefix(key) + patch[key] };
      }
    }
  } else if (patch.title === undefined) {
    throw new BlockError("Supply at least one changed field.");
  }

  const result = editSources(raw, current, { type: "edit", source, title: patch.title, blocks });

  if ("error" in result) throw new BlockError(result.error);

  return result.raw;
}
