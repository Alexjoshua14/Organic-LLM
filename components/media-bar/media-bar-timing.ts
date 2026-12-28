/**
 * Media bar motion, shared by the read-aloud player and the live voice bar.
 *
 * The bar starts one bar height down, behind the composer, and rises into view. The entrance
 * settles (design principle 2); the exit clears faster. Under reduced motion only opacity changes.
 */
export const MEDIA_BAR_ENTER_MS = 420;
export const MEDIA_BAR_EXIT_MS = 220;
/** Organic LLM's standard settle curve, shared with the Speak stage transitions. */
export const MEDIA_BAR_EASE = [0.25, 0.46, 0.45, 0.94] as const;
