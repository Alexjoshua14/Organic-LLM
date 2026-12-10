import type { Transition } from "framer-motion";

/**
 * Recipe card (Next) motion — docs/design/recipe-card-lab.md.
 *
 * The card grows and shrinks in place when it opens, so the conversation below it moves with it.
 * Near-critical damping (critical ≈ 2·√(k·m) ≈ 39) settles in about 250ms with no visible bounce,
 * inside the motion doc's 250–400ms enter band. Same feel as the composer shift spring.
 */
export const RECIPE_CARD_HEIGHT_SPRING: Transition = {
  type: "spring",
  stiffness: 380,
  damping: 36,
  mass: 1,
};

/** Incoming body fades in after the height starts moving, so text never pops in clipped. */
export const RECIPE_CARD_BODY_ENTER: Transition = { duration: 0.25, delay: 0.05, ease: "easeOut" };

/** Outgoing body leaves faster than the new one arrives (exits are snappier than entrances). */
export const RECIPE_CARD_BODY_EXIT: Transition = { duration: 0.15, ease: "easeIn" };

/**
 * Glance view: ingredient rows shown before "All N ingredients". Caps the collapsed card at about
 * half a screen whatever the recipe length.
 */
export const RECIPE_CARD_GLANCE_INGREDIENTS = 8;

/** Glance view: step headlines shown before "+N more steps". */
export const RECIPE_CARD_GLANCE_STEPS = 5;

/**
 * Below this many ingredients the list stays flat, in recipe order. A short list read top to
 * bottom is easier than one split into groups of two; labels only pay off on long lists.
 */
export const RECIPE_CARD_GROUP_MIN_INGREDIENTS = 12;

/** Reduced motion: the height snaps instead of springing. */
export const RECIPE_CARD_INSTANT: Transition = { duration: 0 };
