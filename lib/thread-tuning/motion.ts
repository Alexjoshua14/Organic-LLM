/**
 * Thread-tuning motion. Why these values and the approved range: docs/design/thread-tuning.md.
 * CSS reads them through the `--tt-*` custom properties set from these constants.
 */

/** Pencil tilt on hover/focus: a quick lean, felt more than seen. */
export const THREAD_TUNING_ICON_TILT_MS = 180;

/** The nib's underline drawing itself in on hover/focus, and staying drawn while open. */
export const THREAD_TUNING_ICON_DRAW_MS = 260;

/** Rejected input: the composer shakes once while the text returns. Exits stay short. */
export const THREAD_TUNING_REJECT_MS = 360;

/** Panel enter / exit, matching the /btw panel. */
export const THREAD_TUNING_PANEL_ENTER_S = 0.2;
export const THREAD_TUNING_PANEL_EXIT_S = 0.14;

/** Starter chips cascade in, one beat apart. */
export const THREAD_TUNING_STARTER_STAGGER_S = 0.04;

/** The lean overshoots a touch and settles, like a pen picked up. */
export const THREAD_TUNING_ICON_EASE = "cubic-bezier(0.34, 1.56, 0.64, 1)";

/** A damped shake: hard first swing, quick settle. */
export const THREAD_TUNING_REJECT_EASE = "cubic-bezier(0.36, 0.07, 0.19, 0.97)";

export const threadTuningMotionVars = {
  "--tt-icon-tilt-ms": `${THREAD_TUNING_ICON_TILT_MS}ms`,
  "--tt-icon-draw-ms": `${THREAD_TUNING_ICON_DRAW_MS}ms`,
  "--tt-icon-ease": THREAD_TUNING_ICON_EASE,
  "--tt-reject-ms": `${THREAD_TUNING_REJECT_MS}ms`,
  "--tt-reject-ease": THREAD_TUNING_REJECT_EASE,
} as const;
