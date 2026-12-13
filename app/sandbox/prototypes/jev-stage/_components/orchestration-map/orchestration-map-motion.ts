/**
 * Expedition map motion — brief functional presence, exits faster than entrances.
 * Kept beside the effect (design backbone). Ranges match Stage grid enter/exit.
 */

/** Panel opens into place. */
export const ORCHESTRATION_MAP_ENTER_MS = 220;

/** Panel closes / focus clears. */
export const ORCHESTRATION_MAP_EXIT_MS = 140;

/** Trace line ripple budget (matches Jev status ripple band). */
export const ORCHESTRATION_TRACE_RIPPLE_MS = 480;

/** World units between isometric cells (Three scene, not CSS px). */
export const ORCHESTRATION_CELL_SPAN = 1.35;

/** Orthographic frustum half-extent for the party field. */
export const ORCHESTRATION_FRUSTUM = 5.5;

/** Max device pixel ratio for the map canvas (low-power friendly). */
export const ORCHESTRATION_MAX_DPR = 1.25;

/** Canvas frame budget while the tab is visible. */
export const ORCHESTRATION_FRAME_MS = 1000 / 24;
