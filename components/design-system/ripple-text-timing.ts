/**
 * Timing for `RippleText`: a line that arrives while the person watches reveals grapheme by
 * grapheme in Lumen ink, cools to its own colour, then settles to plain text. Approved values and
 * their reasons: docs/design/motion-and-text-timing.md (Text ripple). The component hands these to
 * `styles/RippleText.css` as custom properties, so this file is their only source.
 */

/** Stagger between graphemes of a status-length line. */
export const RIPPLE_TEXT_STAGGER_MS = 10;

/** Stagger between graphemes of chat-length text, such as a streamed reply. */
export const RIPPLE_TEXT_CHAT_STAGGER_MS = 5;

/** Each grapheme fades in over this. */
export const RIPPLE_TEXT_REVEAL_MS = 50;

/** Once revealed, each grapheme cools from the ink to the line's own colour over this. */
export const RIPPLE_TEXT_COOLING_MS = 150;

/** The last grapheme starts within this of the first; longer text staggers faster. */
export const RIPPLE_TEXT_WAVE_CAP_MS = 500;

/** A container that arrives fades in and rises over this, and its text ripples after it. */
export const RIPPLE_TEXT_ENTRANCE_MS = 180;

/**
 * A rippled line renders as plain text again this long after its latest batch. It is also the
 * quiet spell after the tab returns or a panel changes view, when nothing ripples.
 */
export const RIPPLE_TEXT_ACTIVE_MS = 1_200;

export type RippleTextPace = "status" | "chat";

/** The stagger for a batch of `count` graphemes, shortened so the wave stays within its cap. */
export function rippleTextStaggerMs(count: number, pace: RippleTextPace = "status"): number {
  const base = pace === "chat" ? RIPPLE_TEXT_CHAT_STAGGER_MS : RIPPLE_TEXT_STAGGER_MS;

  return count > 1 ? Math.min(base, RIPPLE_TEXT_WAVE_CAP_MS / (count - 1)) : 0;
}

/** Everything a batch of `count` graphemes takes, from its start to its last grapheme cooling. */
export function rippleTextBatchMs(
  count: number,
  pace: RippleTextPace = "status",
  offsetMs = 0
): number {
  return (
    offsetMs +
    Math.max(0, count - 1) * rippleTextStaggerMs(count, pace) +
    RIPPLE_TEXT_REVEAL_MS +
    RIPPLE_TEXT_COOLING_MS
  );
}
