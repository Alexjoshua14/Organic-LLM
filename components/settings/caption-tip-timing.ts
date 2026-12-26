/**
 * Timing for shared explanatory captions (Quick settings + Preferences rows).
 * Keep in sync with docs/design/switches-and-quick-settings.md.
 */

/** Intentional hover before a caption appears (research band: 2–3 s). */
export const CAPTION_INTENTIONAL_HOVER_MS = 2500;

/**
 * After leaving one caption for a sibling, open the next after this short beat
 * instead of another full intentional hover.
 */
export const CAPTION_HANDOFF_MS = 180;

/** Pointer grace across the gap into the caption popover. */
export const CAPTION_CLOSE_GRACE_MS = 120;

/**
 * Window after a caption closes (or is left) during which entering another
 * label counts as a warm sibling handoff.
 */
export const CAPTION_HANDOFF_WINDOW_MS = 450;
