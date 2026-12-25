import type { JSONContent } from "@tiptap/core";
import type { Node as ProseMirrorNode, Schema } from "@tiptap/pm/model";
import type { Token, Tokens } from "marked";

import { getSchema } from "@tiptap/core";
import { MarkdownManager } from "@tiptap/markdown";
import { Marked } from "marked";

import { markdownExtensions } from "./extensions";
import { meaning, writeNode } from "./write-markdown";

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

/** Pasted as it is rather than read as Markdown, which takes `\.` for an escaped dot. */
export const FILE_PATH_REASON = "the backslashes in a file path";

/** Markdown has no underline: Tiptap would write it as HTML nobody typed. */
export const documentExtensions = () => markdownExtensions({ underline: false });

/** A private instance: Tiptap registers tokenizers on the shared `marked` singleton. */
const reader = new Marked({ gfm: true });

let engine: { manager: MarkdownManager; schema: Schema } | null = null;

function getEngine() {
  if (!engine) {
    const extensions = documentExtensions();

    engine = { manager: new MarkdownManager({ extensions }), schema: getSchema(extensions) };
  }

  return engine;
}

const isBlank = (node: ProseMirrorNode) => node.type.name === "paragraph" && !node.childCount;

/** An empty list item or quote comes back with nothing in it, which the schema does not allow. */
const fillEmptyItems = (node: JSONContent): JSONContent => ({
  ...node,
  ...((node.type === "listItem" || node.type === "blockquote") && !node.content?.length
    ? { content: [{ type: "paragraph" }] }
    : node.content && { content: node.content.map(fillEmptyItems) }),
});

// Code spans and escapes match first, to be left alone.
const LETTER_MARKER =
  /\\[^\n]|(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|^((?:[ \t]|>|[-*+][ \t]|\d+[.)][ \t])*(?:[A-Za-z]{1,2}|[ivxlcdmIVXLCDM]+))([.)])(?=\s|$)/gm;

/** Tiptap starts a lettered list at `a. Paris` and `Dr. Who`. Markdown has none: it is prose. */
function keepLetterMarkers(source: string) {
  if (!/^[ \t>\-*+\d.)]*[A-Za-z]+[.)](?=\s|$)/m.test(source)) return source;

  return reader
    .lexer(source)
    .map((token) =>
      ["paragraph", "heading", "list", "blockquote"].includes(token.type) && !holdsCode(token)
        ? token.raw.replace(LETTER_MARKER, (match, _code, before?: string, mark?: string) =>
            before ? `${before}\\${mark}` : match
          )
        : token.raw
    )
    .join("");
}

/** Parse Markdown for an editor on this schema. */
export function parseMarkdown(source: string): JSONContent {
  const { content = [] } = fillEmptyItems(
    getEngine().manager.parse(keepLetterMarkers(source.replace(/\r\n?/g, "\n")))
  );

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

const decodeEntities = (text: string) =>
  text.replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
/** Not in code, where a backslash is a backslash. */
const dropEscapes = (text: string) =>
  text.replace(
    /(?<![\\`])(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)|\\([\\`*_{}[\]()#+\-.!~|<>$^=:])/g,
    (match, _code, character?: string) => character ?? match
  );
/** `[https://x.com](https://x.com)` was a bare address. */
const bareLinks = (text: string) =>
  text
    .replace(/\[(https?:\/\/[^\]\s]+)\]\(\1\)/g, "$1")
    .replace(/\[([^\]\s]+@[^\]\s]+)\]\(mailto:\1\)/g, "$1");
const withoutCode = (text: string) => text.replace(/(`+)[\s\S]*?\1/g, "");

/**
 * The plainest Markdown that reads back as this block. Every candidate is checked by parsing it,
 * so a spelling that would change the text, its formatting or its structure is never used.
 */
function writeBlock(node: ProseMirrorNode): string {
  const target = toEngineNode(node);
  const written = getEngine()
    .manager.serialize({ type: "doc", content: [target.toJSON()] })
    .replace(/\n+$/, "");

  if (node.type.spec.code) return written;
  const wanted = JSON.stringify(meaning(target));
  const holdsNbsp = target.textContent.includes("&nbsp;");
  const typedMath = holdsMath(target.textContent);
  const readBack = (candidate: string) => {
    if (!holdsNbsp && candidate.includes("&nbsp;")) return null;
    const nodes = parseNodes(candidate);

    return nodes?.length === 1 && JSON.stringify(meaning(nodes[0]!)) === wanted ? nodes[0]! : null;
  };
  // It must also open formatted again: `<em>` and `- [ ]` read back, but only as source.
  const reopens = (candidate: string) =>
    !hasRawFilePath(withoutCode(candidate)) &&
    (typedMath || !holdsMath(withoutCode(candidate))) &&
    (!/[<[|]/.test(candidate) || !findUnsupported(reader.lexer(candidate)));
  // Tiptap reads `- 2. eggs` as text. Everyone else, the support check included, reads a list.
  const agreed = (candidate: string, node: ProseMirrorNode) =>
    sameWhenSpelledOut([node], outlineOf(candidate));
  const plain = decodeEntities(dropEscapes(written));
  const strict = () => writeNode(target, { escape: true });
  const literal = () => writeNode(target, { escape: true, addresses: true });
  const candidates = [
    () => bareLinks(plain),
    () => plain,
    () => bareLinks(decodeEntities(written)),
    () => decodeEntities(written),
    () => dropEscapes(written),
    () => written,
    () => writeNode(target, { escape: false }),
    strict,
    literal,
  ];
  const tried = new Set<string>();

  for (const write of candidates) {
    // A space in front of a paragraph means nothing, except to a list above it. Nor does a line
    // break at its end.
    const candidate =
      node.type.name === "paragraph"
        ? write().replace(/^[ \t\n]+|[ \t]*\n[ \t\n]*$/g, "")
        : write();

    if (tried.has(candidate)) continue;
    tried.add(candidate);
    const read = reopens(candidate) && readBack(candidate);

    if (read && agreed(candidate, read)) return candidate;
  }
  const tagged = [false, true].map((addresses) =>
    writeNode(target, { escape: true, tags: true, addresses })
  );

  return tagged.find(readBack) ?? literal();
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

    // Whether a space is bold says nothing, and spellings differ on it.
    for (const part of text.split(/([ \t\n]+)/)) {
      const at = /^[ \t\n]/.test(part) && !own.includes("code") ? "" : key;
      const last = runs.at(-1);

      if (last?.marks === at) last.text += part;
      else if (part) runs.push({ text: part, marks: at });
    }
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

function holdsCode(token: Token): boolean {
  if (token.type === "code") return true;

  return [
    ...((token as Tokens.List).items ?? []),
    ...(("tokens" in token && token.tokens) || []),
  ].some(holdsCode);
}

/**
 * `C:\Users\me\.ssh` or `\\server\share` as plain text, where Markdown would drop a backslash. One
 * already written as Markdown has every backslash doubled.
 */
function hasRawFilePath(prose: string) {
  return [...prose.matchAll(/(?:\b[A-Za-z]:(?=\\)|(?<!\S)(?=\\\\\w))\S+/g)].some(([path]) => {
    const rest = path.replace(/^[A-Za-z]:/, "");
    const pairs = rest.match(/\\\\/g)?.length ?? 0;
    let single = rest.replace(/\\\\/g, "");

    // Doubled backslashes mean Markdown already, where `\*` and `\_` are escapes of its own.
    if (pairs > (path === rest ? 1 : 0)) single = single.replace(/\\[*_`[\]<~|.]/g, "");

    return rest.startsWith("\\\\") && path === rest
      ? single.includes("\\")
      : /\\[!-/:-@[-`{-~]/.test(single);
  });
}

const outlineOf = (source: string) => JSON.stringify(outline(reader.lexer(source)));

/**
 * Do these blocks, written with every bit of syntax escaped, still describe the same document? It
 * shows up Tiptap reading syntax as plain text. An address is left alone at first; one that would
 * run on into the text after it (`https://x.com` then code) has to be escaped too.
 */
const sameWhenSpelledOut = (nodes: ProseMirrorNode[], wanted: string) =>
  [false, true].some(
    (addresses) =>
      outlineOf(joinBlocks(nodes, (node) => writeNode(node, { escape: true, addresses }))) ===
      wanted
  );

/** Syntax formatted editing has no place for, by the name a person would use. */
function findUnsupported(tokens: Token[]): string | null {
  let found: string | null = null;

  const visit = (token: Token) => {
    if (found) return;
    // The text of a list item holds tokens of its own, code among them.
    const plain = (token.type === "text" && !token.tokens) || token.type === "escape";
    const text = plain ? token.raw : "";

    if (token.type === "table") found = "tables";
    else if (token.type === "html") found = "HTML";
    else if (token.type === "image") found = "images";
    else if (token.type === "link" && !(token as Tokens.Link).text.trim())
      found = "links without text";
    else if (token.type === "list" && token.raw.includes("\t") && holdsCode(token))
      found = "tabs in a list’s code";
    else if (token.type === "def") found = "reference links or footnotes";
    else if (token.type === "checkbox" || (token.type === "list_item" && token.task))
      found = "task lists";
    else if (/\[\^[^\]\s]+\]/.test(text)) found = "reference links or footnotes";
    if (found) return;
    if (token.type === "list") (token as Tokens.List).items.forEach(visit);
    else (token as Tokens.Generic).tokens?.forEach(visit);
  };

  tokens.forEach(visit);

  return found;
}

/** LaTeX between dollar signs. `\$` is only a dollar. */
function holdsMath(prose: string) {
  const text = prose.replace(/(?<!\\)\\\$/g, "");

  return /\$\$[\s\S]+?\$\$/.test(text) || /\$[^$\n]*\\[^$\n]*\$/.test(text);
}

/** Front matter and LaTeX mean nothing to a Markdown parser, which would quietly reformat them. */
function findForeign(source: string, tokens: Token[]): string | null {
  if (
    /^---[ \t]*\n[\s\S]*?\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.test(source) &&
    /^---[ \t]*\n[\w-]+:/.test(source)
  )
    return "front matter";
  const prose = withoutCode(
    tokens
      .filter((token) => token.type !== "code")
      .map((token) => token.raw)
      .join("")
  );

  if (holdsMath(prose)) return "math";
  if (hasRawFilePath(prose)) return FILE_PATH_REASON;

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
      const wanted = JSON.stringify(outline(tokens));

      // The second is what an edit would save.
      if (sameWhenSpelledOut(nodes, wanted) && outlineOf(joinBlocks(nodes, writeBlock)) === wanted)
        return { ok: true };
    }
  } catch {
    // A parser that throws cannot vouch for the text.
  }

  return { ok: false, reason: "some of its Markdown" };
}

// ---------------------------------------------------------------------------------------------
// Keeping the source of untouched blocks

/**
 * A block written to follow `before`. A list takes in a list, code or quote written right after
 * it, so that one is given another marker or a fence.
 */
function writeAfter(
  before: ProseMirrorNode | undefined,
  beforeText: string,
  node: ProseMirrorNode,
  text: string
) {
  if (!before?.type.name.endsWith("List") || node.type.name === "paragraph") return text;
  if (parseNodes(`${beforeText}\n\n${text}`)?.length === 2) return text;
  const target = toEngineNode(node);
  const wanted = JSON.stringify(meaning(target));
  const reads = (other: string) => {
    const nodes = parseNodes(`${beforeText}\n\n${other}`);

    return nodes?.length === 2 && JSON.stringify(meaning(nodes[1]!)) === wanted;
  };
  const swapped = text
    .replace(/^[-*+](?=[ \n]|$)/gm, (marker) => (marker === "-" ? "*" : "-"))
    .replace(/^(\d+)([.)])(?=[ \n]|$)/gm, (_, number, mark) => number + (mark === "." ? ")" : "."));

  // The text is known to read back, so prefer it with only its markers changed.
  if (reads(swapped)) return swapped;
  for (const alternate of [false, true]) {
    const other = writeNode(target, { escape: true }, alternate);

    if (parseNodes(`${beforeText}\n\n${other}`)?.length === 2) return other;
  }

  return text;
}

/** Blocks joined by blank lines. An empty paragraph is one more blank line, never `&nbsp;`. */
function joinBlocks(nodes: ProseMirrorNode[], write: (node: ProseMirrorNode) => string) {
  const last = nodes.findLastIndex((node) => !isBlank(node));
  let before: ProseMirrorNode | undefined;
  let beforeText = "";

  return nodes
    .slice(0, last + 1)
    .map((node) => {
      if (isBlank(node)) return "";
      beforeText = writeAfter(before, beforeText, node, write(node));
      before = node;

      return beforeText;
    })
    .join("\n\n");
}

/** Where a block sat in the source: its text, position, and what separated it from the next. */
type Origin = {
  text: string;
  order: number;
  gap: string;
  blanksAfter: number;
  /** Closes a fence the source left open, once something follows it. */
  close: string;
};

export type MarkdownDocument = {
  /** Content for the editor, to be passed as JSON. */
  readonly content: JSONContent;
  /** Tie the editor's first document to the source it came from. */
  attach: (doc: ProseMirrorNode) => void;
  /** The document as Markdown: the source itself while nothing has changed. */
  serialize: (doc: ProseMirrorNode) => string;
};

/** Code runs to the end of the text when its fence was never closed. */
function missingFence(token: Token) {
  const fence = token.type === "code" ? /^ {0,3}(`{3,}|~{3,})/.exec(token.raw)?.[1] : undefined;
  const last = token.raw.trimEnd().split("\n").slice(1).at(-1)?.trim() ?? "";

  if (!fence || (last.length >= fence.length && last === fence[0]!.repeat(last.length))) return "";

  return `\n${fence}`;
}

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

        previous = {
          text,
          order: order++,
          gap: token.raw.slice(text.length),
          blanksAfter: 0,
          close: missingFence(token),
        };
        origins.set(node, previous);
        at++;
      }
    },
    serialize(doc) {
      const nodes = withoutTrailingBlanks(children(doc));

      if (opened && sameNodes(nodes, opened)) return source;
      let text = "";
      let previous: Origin | undefined;
      let before: ProseMirrorNode | undefined;
      let beforeText = "";
      let blanks = 0;

      for (const node of nodes) {
        if (isBlank(node)) {
          blanks++;
          continue;
        }
        const origin = origins.get(node);

        const kept = Boolean(previous && origin?.order === previous.order + 1);

        text += previous?.close ?? "";
        if (!text) text = origin?.order === 0 ? lead : "\n\n".repeat(blanks);
        else if (previous && kept && blanks === previous.blanksAfter && previous.gap)
          text += previous.gap;
        else text += "\n\n".repeat(blanks + 1);
        beforeText =
          kept && beforeText === previous!.text
            ? write(node)
            : writeAfter(before, beforeText, node, write(node));
        text += beforeText;
        before = node;
        previous = origin;
        blanks = 0;
      }

      return text;
    },
  };
}
