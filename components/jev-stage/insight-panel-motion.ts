/**
 * Insight's minimize and restore: the panel closes into its top-right corner and opens back out
 * of it, as the Rabbit Holes debug panel does. Brief disclosure band (160–240ms, exit faster than
 * entrance) from docs/design/motion-and-text-timing.md. Reduced motion is instant.
 */
export const INSIGHT_RESTORE_MS = 220;
export const INSIGHT_MINIMIZE_MS = 160;

/** Clipped to nothing at the top-right corner, and fully shown. */
export const INSIGHT_CLOSED_CLIP = "inset(0% 0% 100% 100%)";
export const INSIGHT_OPEN_CLIP = "inset(0% 0% 0% 0%)";
