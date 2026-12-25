import type { Mark, Node as ProseMirrorNode } from "@tiptap/pm/model";

/*
 * A strict Markdown writer for the blocks Tiptap's own writer gets wrong: text that looks like
 * syntax inside a list or quote, line breaks there, overlapping emphasis and empty nested items.
 * Callers read every result back before using it.
 */

export type WriteOptions = {
  /** Escape every character that could be syntax, not only those that would start a block. */
  escape: boolean;
  /** Escape inside web and email addresses too, so that they stay plain text. */
  addresses?: boolean;
  /** Emphasis as tags, for the few spans Markdown delimiters cannot express (`**a.**b`). */
  tags?: boolean;
};

const isBlank = (node: ProseMirrorNode) => node.type.name === "paragraph" && !node.childCount;
const isEmptyText = (node: ProseMirrorNode) =>
  node.type.name === "paragraph" && !node.textContent.trim();
const isList = (node?: ProseMirrorNode) =>
  node?.type.name === "bulletList" || node?.type.name === "orderedList";

/** The children Markdown can express. An empty paragraph only counts as a list item's first. */
function blocksIn(node: ProseMirrorNode) {
  const blocks: ProseMirrorNode[] = [];

  node.forEach((child, _offset, index) => {
    if (!isBlank(child) || (node.type.name === "listItem" && index === 0)) blocks.push(child);
  });

  return blocks;
}

// ---------------------------------------------------------------------------------------------
// Text

/** Literal text that would start a block: `- a`, `1. a`, `# a`, `> a`, `---`, or an indent. */
export const escapeLineStarts = (text: string) =>
  text
    .split("\n")
    .map((line) =>
      line
        .replace(/^[ \t]+/, "")
        .replace(/^(\d+|[A-Za-z]{1,2}|[ivxlcdmIVXLCDM]+)([.)])(?=\s|$)/, "$1\\$2")
        .replace(/^([-+*]|#{1,6})(?=\s|$)/, "\\$1")
        .replace(/^(=+|>|[-_]{2,}|`{3,}|~{3,})/, "\\$1")
    )
    .join("\n");

const ADDRESS = /((?:https?:\/\/|ftp:\/\/|www\.)[^\s<]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)/i;
const escapeSyntax = (text: string) =>
  text.replace(/[\\`*_[\]<~|$]/g, "\\$&").replace(/&(?=#?\w+;)/g, "&amp;");

/** An address is read as it stands: a backslash in `my\_repo` would become part of the link. */
const escapeText = (text: string) =>
  text
    .split(ADDRESS)
    .map((part, index) => (index % 2 ? part : escapeSyntax(part)))
    .join("");
/** Every character escaped, with the marks that turn an address into a link. */
const escapeAll = (text: string) =>
  escapeSyntax(text)
    .replace(/(https?|ftp):(?=\/\/)/gi, "$1\\:")
    .replace(/(www)\./gi, "$1\\.")
    .replace(/(?<=\w)@(?=\w)/g, "\\@")
    // Or `A:\*` would pass for a file path.
    .replace(/\b([A-Za-z]):(?=\\)/g, "$1\\:");
/** Tags take a backslash for text, so inside them syntax is spelled as character references. */
const escapeInTags = (text: string) =>
  text.replace(/[\\`*_[\]<>~|&]/g, (character) => `&#${character.charCodeAt(0)};`);

type Span = { text: string; code: boolean; link: string | null; marks: string[] };

const DELIMITERS: Record<string, [string, string]> = {
  bold: ["**", "strong"],
  italic: ["*", "em"],
  strike: ["~~", "s"],
};

function codeSpan(text: string) {
  const longest = Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longest + 1);
  const pad = /^`|`$|^ .*[^ ].* $/.test(text) ? " " : "";

  return fence + pad + text + pad + fence;
}

function linkTarget(href: string, title: unknown) {
  const target = /[\s()<>]/.test(href) ? `<${href.replace(/[<>]/g, "\\$&")}>` : href;

  return `(${target}${title ? ` "${String(title).replace(/["\\]/g, "\\$&")}"` : ""})`;
}

function spansOf(node: ProseMirrorNode, { escape, addresses, tags }: WriteOptions): Span[] {
  const spans: Span[] = [];

  node.forEach((child) => {
    const link = child.marks.find((mark) => mark.type.name === "link");
    const base = {
      link: link ? linkTarget(String(link.attrs.href ?? ""), link.attrs.title) : null,
      code: child.marks.some((mark) => mark.type.name === "code"),
    };
    const marks = child.marks.map((mark) => mark.type.name).filter((name) => DELIMITERS[name]);
    // Text inside a link cannot hold another address.
    const write = !escape
      ? (value: string) => value
      : tags && marks.length
        ? escapeInTags
        : link
          ? escapeSyntax
          : addresses
            ? escapeAll
            : escapeText;

    if (child.type.name === "hardBreak") {
      spans.push({ ...base, code: false, marks: [], text: "\\\n" });

      return;
    }
    const text = (child.text ?? "").replace(/\n\s*\n/g, "\n");

    if (base.code) {
      spans.push({ ...base, marks, text: codeSpan(text.replace(/\n/g, " ")) });

      return;
    }
    // Emphasis cannot begin or end with a space, so the spaces go outside it.
    const [, before, middle, after] = /^(\s*)([\s\S]*?)(\s*)$/.exec(text)!;

    if (before) spans.push({ ...base, marks: [], text: before });
    if (middle) spans.push({ ...base, marks, text: write(middle) });
    if (after) spans.push({ ...base, marks: [], text: after });
  });
  // A break at the end of a block means nothing in Markdown, and would show as a backslash.
  while (
    spans.at(-1)?.text === "\\\n" ||
    (spans.at(-2)?.text === "\\\n" && !spans.at(-1)!.text.trim())
  )
    spans.pop();

  return spans;
}

function writeInline(node: ProseMirrorNode, options: WriteOptions) {
  const spans = spansOf(node, options);
  const open: string[] = [];
  let link: string | null = null;
  let out = "";
  const start = (name: string) =>
    options.tags ? `<${DELIMITERS[name]![1]}>` : DELIMITERS[name]![0];
  const end = (name: string) =>
    options.tags ? `</${DELIMITERS[name]![1]}>` : DELIMITERS[name]![0];
  /** How many spans in a row carry a mark: the longest opens first, so the rest nest inside. */
  const reach = (name: string, from: number) => {
    let to = from;

    while (spans[to]?.marks.includes(name) && spans[to]!.link === spans[from]!.link) to++;

    return to - from;
  };
  const closeTo = (depth: number) => {
    while (open.length > depth) out += end(open.pop()!);
  };

  spans.forEach((span, index) => {
    if (span.link !== link) {
      closeTo(0);
      if (link) out += `]${link}`;
      // `!` in front of a link would make it an image.
      if (span.link) out = `${out.replace(/!$/, "\\!")}[`;
      link = span.link;
    }
    const kept = open.findIndex((name) => !span.marks.includes(name));

    if (kept >= 0) closeTo(kept);
    span.marks
      .filter((name) => !open.includes(name))
      .sort((a, b) => reach(b, index) - reach(a, index))
      .forEach((name) => {
        out += start(name);
        open.push(name);
      });
    out += span.text;
  });
  closeTo(0);

  // A blank line would end the block: a line break can be followed by an old line's end.
  return (link ? `${out}]${link}` : out).replace(/\n[ \t]*\n/g, "\n");
}

// ---------------------------------------------------------------------------------------------
// Blocks

const indent = (text: string, width: number) =>
  text.replace(/\n(?=[^\n])/g, `\n${" ".repeat(width)}`);

function writeBlocks(blocks: ProseMirrorNode[], options: WriteOptions, inItem: boolean) {
  let text = "";
  let alternate = false;

  blocks.forEach((block, index) => {
    const previous = blocks[index - 1];

    // Two lists of one kind in a row stay two only with different markers.
    alternate = isList(block) && previous?.type === block.type && !alternate;
    if (previous) {
      // `-` right under a line of text would underline it as a heading.
      const startsEmpty = isList(block) && isEmptyText(block.firstChild!.firstChild!);
      const tight = inItem && previous.type.name === "paragraph" && isList(block) && !startsEmpty;

      text += tight ? "\n" : "\n\n";
    }
    text += writeNode(block, options, alternate);
  });

  return text;
}

export function writeNode(node: ProseMirrorNode, options: WriteOptions, alternate = false): string {
  switch (node.type.name) {
    case "heading": {
      const text = writeInline(node, options).replace(/\\?\n/g, " ");

      return `${"#".repeat(Number(node.attrs.level))} ${text.trimEnd().replace(/#(?=#*$)/g, "\\#")}`;
    }
    case "codeBlock": {
      const code = node.textContent;
      const longest = Math.max(2, ...(code.match(/`{3,}/g) ?? []).map((run) => run.length));
      const fence = "`".repeat(longest + 1);

      return `${fence}${node.attrs.language ?? ""}\n${code}\n${fence}`;
    }
    case "horizontalRule":
      return "---";
    case "blockquote":
      return writeBlocks(blocksIn(node), options, false)
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
    case "bulletList":
    case "orderedList": {
      const items: string[] = [];

      node.forEach((item, _offset, index) => {
        const marker =
          node.type.name === "bulletList"
            ? alternate
              ? "*"
              : "-"
            : `${Number(node.attrs.start ?? 1) + index}${alternate ? ")" : "."}`;
        const text = writeBlocks(blocksIn(item), options, true);

        const body = indent(text, marker.length + 1);

        // An empty item: `2.` needs its space to be a number, and `-` must not have one. When it
        // has blocks of its own, they start on the next line.
        if (!text) items.push(node.type.name === "orderedList" ? `${marker} ` : marker);
        else if (text.startsWith("\n")) items.push(marker + body.replace(/^\n+/, "\n"));
        else items.push(`${marker} ${body}`);
      });

      return items.join("\n");
    }
    default:
      return escapeLineStarts(writeInline(node, options));
  }
}

// ---------------------------------------------------------------------------------------------
// Comparing

/** An address linked to itself. Whether the editor has linked it yet says nothing about the text. */
const isBareAddress = (mark: Mark, text: string) =>
  !mark.attrs.title && ["", "http://", "mailto:"].some((start) => mark.attrs.href === start + text);

/** Would the text right after an address become part of it? */
const runsOn = (mark: Mark, next: string) =>
  String(mark.attrs.href).startsWith("mailto:")
    ? /^[.-]*[\w-]/.test(next)
    : /^[^\s<]*[^\s<?!.,:;*_'"~()]/.test(next);

/**
 * What a block says, without what Markdown cannot: runs of spaces, spaces at the edges of a line
 * and whether those spaces are bold, a break at the very end, and blank paragraphs in a quote.
 */
export function meaning(node: ProseMirrorNode): unknown {
  if (node.type.name === "codeBlock") return ["code", node.attrs.language || "", node.textContent];
  if (node.isTextblock) {
    const flat: [string, string][] = [];
    const isGap = (run?: [string, string]) =>
      run?.[1] === "" && (run[0] === " " || run[0] === "\v");

    node.forEach((child, _offset, index) => {
      // A heading is one line, so a break in it is a space.
      if (child.type.name === "hardBreak" && node.type.name === "heading") {
        if (flat.length && !isGap(flat.at(-1))) flat.push([" ", ""]);

        return;
      }
      if (child.type.name === "hardBreak") {
        if (flat.at(-1)?.[0] === " ") flat.pop();
        flat.push(["\v", ""]);

        return;
      }
      const marks = child.marks
        .filter(
          (mark) =>
            mark.type.name !== "link" ||
            !isBareAddress(mark, child.text ?? "") ||
            runsOn(mark, node.maybeChild(index + 1)?.text ?? "") ||
            // `a_` then a link to `b@c.com` is not the address that was typed.
            (String(mark.attrs.href).startsWith("mailto:") ? /[\w.+-]$/ : /\w$/).test(
              flat.at(-1)?.[0] ?? ""
            )
        )
        .map((mark) =>
          mark.type.name === "link"
            ? `link ${mark.attrs.href} ${mark.attrs.title ?? ""}`
            : mark.type.name
        )
        .sort()
        .join("|");

      const isCode = child.marks.some((mark) => mark.type.name === "code");

      // Spaces in code count; elsewhere only that there is one.
      for (const part of isCode
        ? [(child.text ?? "").replace(/\n/g, " ")]
        : (child.text ?? "").split(/([ \t\n]+)/)) {
        const last = flat.at(-1);

        if (!part) continue;
        if (!isCode && /^[ \t\n]/.test(part)) {
          if (last && !isGap(last)) flat.push([" ", ""]);
        } else if (last && !isGap(last) && last[1] === marks) last[0] += part;
        else flat.push([part, marks]);
      }
    });
    while (isGap(flat.at(-1))) flat.pop();

    return [node.type.name, node.attrs.level ?? 0, flat];
  }

  return [
    node.type.name,
    node.type.name === "orderedList" ? Number(node.attrs.start ?? 1) : 0,
    blocksIn(node).map(meaning),
  ];
}
