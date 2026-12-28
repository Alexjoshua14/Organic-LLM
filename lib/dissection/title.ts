/**
 * The dissection card's one-line title. A model writes it when the reply finishes streaming
 * (`title-server.ts`); until then, or for older replies, an instant heuristic stands in so the
 * card always has a title the moment it opens. Client-safe and synchronous.
 */

import type { UIMessage } from "ai";

export const DISSECTION_TITLE_MAX_CHARS = 90;
/** Replies at or under this length on one line are their own title: no model call. */
export const ONE_LINE_MAX_CHARS = 90;
export const DISSECTION_PART_TYPE = "data-dissection";

export type DissectionTitle = {
  title: string;
  /** `verbatim`: the reply was one line. `model`: written by the title model. */
  source: "verbatim" | "model" | "heuristic";
};

/** Text parts only, joined: what the reader saw, without tool output. */
export function replyPlainText(message: Pick<UIMessage, "parts">): string {
  return message.parts
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")
    .trim();
}

/** Strip the markdown a reader doesn't see as words. */
export function stripMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, "")
    .replace(/(\*\*|__|\*|_|~~)(.+?)\1/g, "$2")
    .replace(/::[\w-]+\{[^}]*\}/g, " ");
}

function clipTitle(text: string): string {
  const single = text
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.:;,]+$/, "");

  if (single.length <= DISSECTION_TITLE_MAX_CHARS) return single;
  const cut = single.slice(0, DISSECTION_TITLE_MAX_CHARS - 1);
  const atWord = cut.slice(0, Math.max(cut.lastIndexOf(" "), DISSECTION_TITLE_MAX_CHARS / 2));

  return `${atWord.trimEnd()}…`;
}

/** The whole reply already fits on one line: show it as-is, never call a model. */
export function fitsOneLine(text: string): boolean {
  const plain = stripMarkdown(text).trim();

  return plain.length > 0 && !/\n/.test(plain) && plain.length <= ONE_LINE_MAX_CHARS;
}

/**
 * Instant title (well under 5ms): the reply's first heading if it has one, otherwise its first
 * clause. Good enough to show while the model-written title is on its way.
 */
export function heuristicTitle(text: string): DissectionTitle {
  if (fitsOneLine(text)) return { title: clipTitle(stripMarkdown(text)), source: "verbatim" };
  const heading = /^\s{0,3}#{1,6}\s+(.+)$/m.exec(text)?.[1];

  if (heading) return { title: clipTitle(stripMarkdown(heading)), source: "heuristic" };
  const plain = stripMarkdown(text).replace(/\s+/g, " ").trim();
  const firstSentence = /^(.{12,}?[.!?])(\s|$)/.exec(plain)?.[1] ?? plain;
  const clause =
    firstSentence.length > DISSECTION_TITLE_MAX_CHARS
      ? (/^(.{12,}?)[,;:—–](\s|$)/.exec(firstSentence)?.[1] ?? firstSentence)
      : firstSentence;

  return { title: clipTitle(clause || "Reply"), source: "heuristic" };
}

/** Model output → one clean line, or null when it isn't usable. */
export function normalizeModelTitle(raw: string): string | null {
  const line = stripMarkdown(raw)
    .split("\n")
    .map((part) => part.trim())
    .find(Boolean);

  if (!line) return null;
  const unquoted = line
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, "")
    .replace(/^(title|summary)\s*:\s*/i, "");

  return unquoted ? clipTitle(unquoted) : null;
}

/** A model-written title stored on the message, if the server has added one. */
export function storedDissectionTitle(message: Pick<UIMessage, "parts">): DissectionTitle | null {
  for (const part of message.parts) {
    if (part.type !== DISSECTION_PART_TYPE) continue;
    const data = (part as { data?: unknown }).data;

    if (
      data &&
      typeof data === "object" &&
      "title" in data &&
      typeof data.title === "string" &&
      data.title.trim()
    ) {
      const source = "source" in data && data.source === "verbatim" ? "verbatim" : "model";

      return { title: data.title, source };
    }
  }

  return null;
}
