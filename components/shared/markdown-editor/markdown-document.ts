import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode, Schema } from "@tiptap/pm/model";
import type { Token, Tokens } from "marked";

import { getSchema } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { Marked } from "marked";

import { markdownExtensions } from "./extensions";

/*
 * Tiptap's Markdown is a one-way street for anything outside its schema: a table becomes a
 * paragraph, a comment disappears, and the loss is stable, so parsing twice proves nothing. For a
 * document someone keeps (rather than a draft they are about to send) this module:
 *
 * 1. checks, before formatted editing starts, that the schema can hold the whole source;
 * 2. writes back only the blocks that changed, so the rest of the source stays byte for byte;
 * 3. writes a changed block as plainly as Markdown allows (`AT&T`, not `AT&amp;T`).
 */

/**
 * The block being typed in is read back on every keystroke, which takes about 60 ms at this length
 * on a Raspberry Pi 5. A longer one (a pasted log, say) is edited as source. The length of the
 * whole text does not matter.
 */
export const FORMATTED_BLOCK_MAX_LENGTH = 12_000;

export type MarkdownSupport = { ok: true } | { ok: false; reason: string };

/** A private instance: Tiptap registers tokenizers on the shared `marked` singleton. */
const reader = new Marked({ gfm: true });

let engine: { manager: MarkdownManager; schema: Schema } | null = null;

function getEngine() {
  if (!engine) {
    const extensions = markdownExtensions();

    engine = { manager: new MarkdownManager({ extensions }), schema: getSchema(extensions) };
  }

  return engine;
}

const isBlank = (node: ProseMirrorNode) => node.type.name === "paragraph" && !node.childCount;

/** Parse Markdown for an editor on this schema. */
export function parseMarkdown(source: string): JSONContent {
  const { content = [] } = getEngine().manager.parse(source.replace(/\r\n?/g, "\n"));

  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] };
}

/** The parsed blocks as real nodes, or null when the result does not fit the schema. */
function parseNodes(source: string): ProseMirrorNode[] | null {
  try {
    const doc = getEngine().schema.nodeFromJSON(parseMarkdown(source));

    doc.check();

    return children(doc);
  } catch {
    return null;
  }
}

function children(doc: ProseMirrorNode) {
  const nodes: ProseMirrorNode[] = [];

  doc.forEach((node) => nodes.push(node));

  return nodes;
}

const sameNodes = (a: ProseMirrorNode[], b: ProseMirrorNode[]) =>
  a.length === b.length && a.every((node, index) => node.eq(b[index]!));

/** Nodes compare only within one schema; an editor has its own. */
const toEngineNode = (node: ProseMirrorNode) => getEngine().schema.nodeFromJSON(node.toJSON());

// ---------------------------------------------------------------------------------------------
// Writing one block

const ESCAPED_PUNCTUATION = /\\([\\`*_{}[\]()#+\-.!~|<>$^=:])/g;
const decodeEntities = (text: string) =>
  text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const dropEscapes = (text: string) => text.replace(ESCAPED_PUNCTUATION, "$1");
/** `[https://x.com](https://x.com)` was a bare address. */
const bareLinks = (text: string) => text.replace(/\[(https?:\/\/[^\]\s]+)\]\(\1\)/g, "$1");
/** Literal text that would start a block: `- a`, `1. a`, `# a`, `---`, or an indent. */
const escapeLineStarts = (text: string) =>
  text
    .split("\n")
    .map((line) =>
      line
        .replace(/^\s+/, "")
        .replace(/^(\d{1,9})([.)])(?=\s|$)/, "$1\\$2")
        .replace(/^([-+*]|#{1,6})(?=\s|$)/, "\\$1")
        .replace(/^([-=_]{2,}|`{3,}|~{3,})/, "\\$1")
    )
    .join("\n");

/**
 * The plainest Markdown that reads back as exactly this block. Every candidate is checked by
 * parsing it, so a simplification that would change the text or its formatting is never used.
 */
function writeBlock(node: ProseMirrorNode): string {
  const target = toEngineNode(node);
  const written = getEngine()
    .manager.serialize({ type: "doc", content: [target.toJSON()] })
    .replace(/\n+$/, "");

  if (node.type.spec.code) return written;
  const readsBack = (candidate: string) => {
    const nodes = parseNodes(candidate);

    return Boolean(nodes && sameNodes(nodes, [target]));
  };
  const plain = decodeEntities(dropEscapes(written));
  const candidates = [
    bareLinks(plain),
    plain,
    bareLinks(decodeEntities(written)),
    decodeEntities(written),
    dropEscapes(written),
    written,
  ];

  const escaped = [escapeLineStarts(plain), escapeLineStarts(written)];

  if (node.type.name === "paragraph") candidates.push(...escaped);
  const exact = [...new Set(candidates)].find(readsBack);

  if (exact !== undefined) return exact;
  // An indent has no literal form in Markdown (four spaces make code). Keep the words as text.
  const words = (value: ProseMirrorNode) => value.textContent.replace(/\s+/g, " ").trim();

  return (
    (node.type.name === "paragraph" &&
      escaped.find((candidate) => {
        const nodes = parseNodes(candidate);

        return (
          nodes?.length === 1 &&
          nodes[0]!.type.name === "paragraph" &&
          words(nodes[0]!) === words(target)
        );
      })) ||
    written
  );
}

// ---------------------------------------------------------------------------------------------
// Checking support

type Run = { text: string; marks: string };

const decodeText = (text: string) =>
  text
    .replace(/&#(\d{1,7});/g, (match, code: string) =>
      Number(code) <= 0x10ffff ? String.fromCodePoint(Number(code)) : match
    )
    .replaceAll("&nbsp;", "\u00a0")
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

/** Inline content as text with a set of marks: `**[a](b)**` and `[**a**](b)` are the same. */
function inlineRuns(tokens: Token[] | undefined, marks: string[] = [], runs: Run[] = []): Run[] {
  const add = (text: string, own = marks) => {
    const key = [...new Set(own)].sort().join("|");
    const last = runs.at(-1);

    if (last?.marks === key) last.text += text;
    else runs.push({ text, marks: key });
  };

  for (const token of tokens ?? []) {
    if (token.type === "br") add("\v");
    else if (token.type === "codespan") add((token as Tokens.Codespan).text, [...marks, "code"]);
    else if (token.type === "strong" || token.type === "em" || token.type === "del")
      inlineRuns(token.tokens, [...marks, token.type], runs);
    else if (token.type === "link") {
      const link = token as Tokens.Link;

      inlineRuns(link.tokens, [...marks, `link ${link.href} ${link.title ?? ""}`], runs);
    } else if (token.type === "text" && token.tokens) inlineRuns(token.tokens, marks, runs);
    else add(decodeText((token as Tokens.Text).text ?? token.raw));
  }

  return runs;
}

/** A document's structure without the spelling choices Markdown leaves open. */
function outline(tokens: Token[]): unknown[] {
  return tokens
    .filter((token) => token.type !== "space")
    .map((token) => {
      switch (token.type) {
        case "code":
          return ["code", token.lang ?? "", token.text];
        case "blockquote":
          return ["quote", outline(token.tokens ?? [])];
        case "list":
          return [
            "list",
            token.ordered ? Number(token.start) : "-",
            (token as Tokens.List).items.map((item) => outline(item.tokens)),
          ];
        case "hr":
          return ["hr"];
        case "heading":
        case "paragraph":
        case "text": {
          const kind = token.type === "heading" ? `h${token.depth}` : "p";
          const runs = inlineRuns(token.tokens ?? [token])
            .map((run) => ({ ...run, text: run.text.replace(/[ \t]*([\n\v])[ \t]*/g, "$1") }))
            .filter((run) => run.text);

          if (runs[0]) runs[0].text = runs[0].text.trimStart();
          const last = runs.at(-1);

          if (last) last.text = last.text.trimEnd();

          return [kind, runs.filter((run) => run.text).map((run) => [run.marks, run.text])];
        }
        default:
          return [token.type, token.raw];
      }
    });
}

/** Syntax formatted editing has no place for, by the name a person would use. */
function findUnsupported(tokens: Token[]): string | null {
  let found: string | null = null;

  const visit = (token: Token) => {
    if (found) return;
    const text = token.type === "text" || token.type === "escape" ? token.raw : "";

    if (token.type === "table") found = "tables";
    else if (token.type === "html") found = "HTML";
    else if (token.type === "image") found = "images";
    else if (token.type === "def") found = "reference links or footnotes";
    else if (token.type === "checkbox" || (token.type === "list_item" && token.task))
      found = "task lists";
    else if (/\[\^[^\]\s]+\]/.test(text)) found = "reference links or footnotes";
    if (found) return;
    if (token.type === "list") (token as Tokens.List).items.forEach(visit);
    else token.tokens?.forEach(visit);
  };

  tokens.forEach(visit);

  return found;
}

/** Front matter and LaTeX mean nothing to a Markdown parser, which would quietly reformat them. */
function findForeign(source: string, tokens: Token[]): string | null {
  if (
    /^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.test(source) &&
    /^---[ \t]*\n[\w-]+:/.test(source)
  )
    return "front matter";
  const prose = tokens
    .filter((token) => token.type !== "code")
    .map((token) => token.raw)
    .join("")
    .replace(/(`+)[\s\S]*?\1/g, "");

  if (/\$\$[\s\S]+?\$\$/.test(prose) || /\$[^$\n]*\\[^$\n]*\$/.test(prose)) return "math";

  return null;
}

/**
 * Can formatted editing hold this Markdown? The source and what the editor would write from
 * scratch are read by an independent parser and must describe the same document.
 */
export function checkMarkdownSupport(source: string): MarkdownSupport {
  const text = source.replace(/\r\n?/g, "\n");

  if (!text.trim()) return { ok: true };
  try {
    const tokens = reader.lexer(text);
    const reason = findForeign(text, tokens) ?? findUnsupported(tokens);

    if (reason) return { ok: false, reason };
    if (tokens.some((token) => token.raw.length > FORMATTED_BLOCK_MAX_LENGTH))
      return { ok: false, reason: "a single passage this long" };
    const nodes = parseNodes(text);

    if (nodes) {
      const rewritten = joinBlocks(nodes, writeBlock);

      if (JSON.stringify(outline(reader.lexer(rewritten))) === JSON.stringify(outline(tokens)))
        return { ok: true };
    }
  } catch {
    // A parser that throws cannot vouch for the text.
  }

  return { ok: false, reason: "some of its Markdown" };
}

// ---------------------------------------------------------------------------------------------
// Keeping the source of untouched blocks

/** Blocks joined by blank lines. An empty paragraph is one more blank line, never `&nbsp;`. */
function joinBlocks(nodes: ProseMirrorNode[], write: (node: ProseMirrorNode) => string) {
  const last = nodes.findLastIndex((node) => !isBlank(node));

  return nodes
    .slice(0, last + 1)
    .map((node) => (isBlank(node) ? "" : write(node)))
    .join("\n\n");
}

/** Where a block sat in the source: its text, position, and what separated it from the next. */
type Origin = { text: string; order: number; gap: string; blanksAfter: number };

export type MarkdownDocument = {
  /** Content for the editor, to be passed as JSON. */
  readonly content: JSONContent;
  /** Tie the editor's first document to the source it came from. */
  attach: (doc: ProseMirrorNode) => void;
  /** The document as Markdown: the source itself while nothing has changed. */
  serialize: (doc: ProseMirrorNode) => string;
};

/** Open a source `checkMarkdownSupport` accepted for formatted editing. */
export function openMarkdownDocument(source: string): MarkdownDocument {
  const origins = new WeakMap<ProseMirrorNode, Origin>();
  // ProseMirror reuses unchanged nodes, so a keystroke rewrites only the block it is in.
  const written = new WeakMap<ProseMirrorNode, string>();
  let lead = "";
  let opened: ProseMirrorNode[] | null = null;

  const withoutTrailingBlanks = (nodes: ProseMirrorNode[]) =>
    nodes.slice(0, nodes.findLastIndex((node) => !isBlank(node)) + 1);

  const write = (node: ProseMirrorNode) => {
    let text = origins.get(node)?.text ?? written.get(node);

    if (text === undefined) {
      text = writeBlock(node);
      written.set(node, text);
    }

    return text;
  };

  return {
    content: parseMarkdown(source),
    attach(doc) {
      const nodes = children(doc);
      const tokens = reader.lexer(source.replace(/\r\n?/g, "\n"));
      let at = 0;
      let order = 0;
      let previous: Origin | null = null;

      opened = withoutTrailingBlanks(nodes);
      for (const token of tokens) {
        if (token.type === "space") {
          if (previous) previous.gap += token.raw;
          else lead += token.raw;
          continue;
        }
        let blanks = 0;

        while (nodes[at] && isBlank(nodes[at]!)) {
          at++;
          blanks++;
        }
        if (previous) previous.blanksAfter = blanks;
        const parsed = parseNodes(token.raw)?.filter((node) => !isBlank(node));
        const node = nodes[at];

        // Stop at the first block that does not line up; the rest is written fresh.
        if (parsed?.length !== 1 || !node || !toEngineNode(node).eq(parsed[0]!)) {
          previous = null;
          break;
        }
        const text = token.raw.replace(/\n+$/, "");

        previous = { text, order: order++, gap: token.raw.slice(text.length), blanksAfter: 0 };
        origins.set(node, previous);
        at++;
      }
    },
    serialize(doc) {
      const nodes = withoutTrailingBlanks(children(doc));

      if (opened && sameNodes(nodes, opened)) return source;
      let text = "";
      let previous: Origin | undefined;
      let blanks = 0;

      for (const node of nodes) {
        if (isBlank(node)) {
          blanks++;
          continue;
        }
        const origin = origins.get(node);

        if (!text) text = origin?.order === 0 ? lead : "\n\n".repeat(blanks);
        else if (
          previous &&
          origin?.order === previous.order + 1 &&
          blanks === previous.blanksAfter &&
          previous.gap
        )
          text += previous.gap;
        else text += "\n\n".repeat(blanks + 1);
        text += write(node);
        previous = origin;
        blanks = 0;
      }

      return text;
    },
  };
}
