/**
 * Message dissection motion. Why and the approved ranges: docs/design/message-dissection.md.
 * The card's geometry morphs on the shared spring (`regular_spring_config`, the same spring as
 * the chat ↔ rabbit hole morph); these constants pace what happens around it.
 */

/** Card body sections arrive after the shell has mostly grown, one beat apart. */
export const DISSECTION_CONTENT_DELAY_S = 0.12;
export const DISSECTION_SECTION_STAGGER_S = 0.05;
export const DISSECTION_SECTION_ENTER_S = 0.22;

/** The conversation fades out under the card, and back in as the card returns to its message. */
export const DISSECTION_CHAT_FADE_MS = 200;

/** Closing: the card springs back onto its message, then hands over. Exits stay short. */
export const DISSECTION_CLOSE_MS = 320;

/** The title swapping from the instant heuristic to the model-written line. */
export const DISSECTION_TITLE_SWAP_S = 0.18;

/**
 * Downward header swipe that dismisses the card on touch devices. Past a finger-width so
 * ordinary scroll attempts on the header don't close it; below a full card flick.
 */
export const DISSECTION_DISMISS_SWIPE_DISTANCE = 56;
