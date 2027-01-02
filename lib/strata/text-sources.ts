import {
  STRATA_TEXT_SOURCES_MAX,
  StrataSourceComposerSettings,
  StrataSourceComposerSettingsSchema,
  StrataTextSourceKind,
  StrataTextSourceNode,
  StrataTextSourceNodeSchema,
} from "@/lib/schemas/strata";
import { createTextBlock, type StrataNotepadBlock } from "@/lib/strata/notepad-blocks";

const SOURCE_URL_LINE_PREFIX = "Source URL:";

/** Resolve exactly one saved note. Never substitute the first source or the combined corpus. */
export function findStrataSource(contentJson: Record<string, unknown> | null, sourceId: string) {
  const raw = contentJson?.textSources;

  if (!Array.isArray(raw) || raw.length > STRATA_TEXT_SOURCES_MAX) return;
  const matches = raw.filter((source) => source?.id === sourceId);

  return matches.length === 1 ? StrataTextSourceNodeSchema.safeParse(matches[0]).data : undefined;
}

export function parseTextSourcesFromContentJson(
  contentJson: Record<string, unknown> | null | undefined
): StrataTextSourceNode[] {
  const raw = contentJson?.textSources;

  if (!Array.isArray(raw)) return [];
  const out: StrataTextSourceNode[] = [];

  for (const item of raw) {
    const parsed = StrataTextSourceNodeSchema.safeParse(item);

    if (parsed.success) out.push(parsed.data);
  }

  return out.slice(0, STRATA_TEXT_SOURCES_MAX);
}

export function parseSourceComposerSettings(
  contentJson: Record<string, unknown> | null | undefined
): StrataSourceComposerSettings | null {
  const raw = contentJson?.sourceComposerSettings;
  const parsed = StrataSourceComposerSettingsSchema.safeParse(raw);

  return parsed.success ? parsed.data : null;
}

/**
 * Deterministic corpus for `raw_text.content` so generation and Strata chat grounding stay stable.
 */
export function buildCorpusFromTextSources(nodes: StrataTextSourceNode[]): string {
  const limited = nodes.slice(0, STRATA_TEXT_SOURCES_MAX);

  return limited
    .map((n, i) => {
      const header = `--- Source ${i + 1}: ${n.title} [${n.kind}] ---\n`;
      const body = n.body.trimEnd();

      return header + body + "\n";
    })
    .join("\n");
}

export function setTextSourcesInContentJson(
  existing: Record<string, unknown> | null | undefined,
  textSources: StrataTextSourceNode[],
  settingsPatch?: Partial<StrataSourceComposerSettings> | null
): Record<string, unknown> {
  const base: Record<string, unknown> = { ...(existing ?? {}) };

  base.textSources = textSources.slice(0, STRATA_TEXT_SOURCES_MAX);
  if (settingsPatch && Object.keys(settingsPatch).length > 0) {
    const prev = parseSourceComposerSettings(existing) ?? {};

    base.sourceComposerSettings = { ...prev, ...settingsPatch };
  }

  return base;
}

/**
 * Short, single-line preview for list cards. Strips the `Source URL:` footer used by web/search imports
 * when there is text before it, then whitespace-collapses and truncates.
 */
export function getStrataTextSourceSynopsis(node: StrataTextSourceNode, maxLen = 180): string {
  let text = (node.body ?? "").trim();

  if (!text) return "";

  const at = text.indexOf(SOURCE_URL_LINE_PREFIX);

  if (at > 0) {
    const before = text.slice(0, at).trim();

    if (before) {
      text = before;
    }
  }

  // The sidebar renders on each edit. Stop at the visible prefix, even on a long note.
  let preview = "";
  let space = false;

  for (const character of text) {
    if (/\s/u.test(character)) {
      space = true;
      continue;
    }
    if (space) preview += " ";
    preview += character;
    if (preview.length > maxLen) {
      let end = Math.max(0, maxLen - 1);

      if (/[\uD800-\uDBFF]/.test(preview.charAt(end - 1))) end--;

      return preview.slice(0, end).trimEnd() + "…";
    }
    space = false;
  }

  return preview;
}

/** Counts whitespace-separated words without allocating a match for each word. */
export function countStrataWords(text: string): number {
  const word = /\S+/gu;
  let count = 0;

  while (word.test(text)) count++;

  return count;
}

/**
 * Choosing a type only makes sense while there is nothing to have a type. An emptied import
 * keeps its identity (and its URL or filename); a legacy source reads as whatever it was stored as.
 */
export function isEmptyStrataSource(source: StrataTextSourceNode): boolean {
  return (source.kind === "user_text" || source.kind === "clipboard") && !source.body.trim();
}

/** Longest text still read as a search excerpt; searches return up to 280 characters. */
const EXCERPT_MAX = 300;

/** What a web source holds besides the `Source URL:` line that search adds. */
function ownText({ body, meta }: Pick<StrataTextSourceNode, "body" | "meta">) {
  const line = sourceUrlLine(meta?.url);

  return body
    .split("\n")
    .filter((text) => text.trim() !== line)
    .join("\n")
    .trim();
}

/** Keeps a search result's address in its text, the only part of a source a draft is given. */
export function sourceUrlLine(url = ""): string {
  return `${SOURCE_URL_LINE_PREFIX} ${url}`;
}

/** What a web source has instead of its page's text: its link, a search excerpt, or other words. */
export function webSourceGap(
  source: Pick<StrataTextSourceNode, "kind" | "body" | "meta" | "textExtracted">
): "link" | "excerpt" | "partial" | null {
  const { kind, body, meta, textExtracted } = source;

  if (!meta?.url || (kind !== "web_query" && kind !== "url")) return null;
  const text = ownText(source);

  if (!text) return "link";
  if (kind === "url" || textExtracted) return null;

  return text.length <= EXCERPT_MAX && body.trim().endsWith(sourceUrlLine(meta.url))
    ? "excerpt"
    : "partial";
}

/** A source's blocks with its page's text. What was there goes only if the text contains it. */
export function withPageText(
  source: StrataTextSourceNode,
  blocks: StrataNotepadBlock[],
  text: string
): StrataNotepadBlock[] {
  const flat = (value: string) => value.replace(/\s+/g, " ").trim();
  const line = sourceUrlLine(source.meta?.url);

  if (flat(text).includes(flat(ownText(source)))) return [createTextBlock(`${text}\n\n${line}`)];

  return [...blocks, createTextBlock(source.body.includes(line) ? text : `${text}\n\n${line}`)];
}

/** The same page, whatever its fragment. */
export function sameStrataUrl(a: string | undefined, b: string | undefined): boolean {
  const page = (value = "") => {
    try {
      const url = new URL(value);

      url.hash = "";

      return url.href;
    } catch {
      return null;
    }
  };

  return page(a) !== null && page(a) === page(b);
}

export function untitledStrataSource(kind: StrataTextSourceKind): string {
  return kind === "user_text" ? "Untitled note" : "Untitled source";
}

export function getStrataTextSourceTypeLabel(kind: StrataTextSourceKind): string {
  switch (kind) {
    case "user_text":
      return "Note";
    case "clipboard":
      return "Pasted text";
    case "file":
      return "File";
    case "web_query":
      return "Web search result";
    case "url":
      return "Web page";
    default: {
      const _exhaustive: never = kind;

      return _exhaustive;
    }
  }
}
