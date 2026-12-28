import { RIPPLE_TEXT_ACTIVE_MS } from "./ripple-text-timing";

/** Keys a gate remembers; the oldest is forgotten past this. */
export const RIPPLE_TEXT_SEEN_LIMIT = 500;

const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter(undefined, { granularity: "grapheme" })
    : null;

/**
 * Split `text` into what a reader sees as single characters, so an emoji sequence, a flag or a
 * letter with a combining accent ripples as one. Without `Intl.Segmenter` it splits by code point.
 */
export function segmentGraphemes(
  text: string,
  graphemes: Pick<Intl.Segmenter, "segment"> | null = segmenter
): string[] {
  if (!graphemes) return Array.from(text);

  return Array.from(graphemes.segment(text), (part) => part.segment);
}

/**
 * Where new graphemes start when `next` extends what is shown, as a stream does; `null` when it
 * replaces it. A grapheme that grew at the join (a combining mark that arrived later) counts as new.
 */
export function rippleTextTailStart(
  shown: readonly string[],
  next: readonly string[]
): number | null {
  if (next.length < shown.length || !next.join("").startsWith(shown.join(""))) return null;
  let start = 0;

  while (start < shown.length && shown[start] === next[start]) start += 1;

  return start;
}

/** What a scope has already shown, so a line ripples once, and only while the person watches. */
export type RippleTextGate = {
  /** False until the scope's first data has rendered, so a load, reload or hydration stays still. */
  armed: boolean;
  /** Nothing ripples before this time (`Date.now`), such as just after the tab returns. */
  quietUntil: number;
  seen: Set<string>;
};

export function createRippleTextGate(): RippleTextGate {
  return { armed: false, quietUntil: 0, seen: new Set() };
}

/** Whether `key` is new while the person watches. It marks nothing; `seeRippleText` does. */
export function rippleTextIsNew(
  gate: RippleTextGate | null,
  key: string,
  now: number,
  hidden: boolean
): boolean {
  return rippleTextCanAnimate(gate, now, hidden) && !gate.seen.has(key);
}

export function rippleTextCanAnimate(
  gate: RippleTextGate | null,
  now: number,
  hidden: boolean
): gate is RippleTextGate {
  return !!gate && gate.armed && !hidden && now >= gate.quietUntil;
}

export function seeRippleText(gate: RippleTextGate, key: string) {
  gate.seen.delete(key);
  gate.seen.add(key);
  if (gate.seen.size > RIPPLE_TEXT_SEEN_LIMIT) {
    gate.seen.delete(gate.seen.values().next().value as string);
  }
}

/** Hold rippling still for a moment: the person changed what they are looking at. */
export function quietRippleText(gate: RippleTextGate, now: number) {
  gate.quietUntil = Math.max(gate.quietUntil, now + RIPPLE_TEXT_ACTIVE_MS);
}
