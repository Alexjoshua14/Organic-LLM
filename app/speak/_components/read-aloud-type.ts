/**
 * Shared by the Read aloud editor and the passage being read, so pressing Start swaps one for
 * the other in place: same frame, same padding, same type. The text never jumps.
 */
export const READ_ALOUD_TEXT =
  "font-commissioner text-lg font-light leading-relaxed text-foreground sm:text-xl";

/**
 * The one scroller inside the frame. It takes the height of its text, and once the frame meets
 * the bottom of the screen it is what shrinks and scrolls, so the playback bar never leaves it.
 */
export const READ_ALOUD_TEXT_AREA =
  "min-h-0 w-full shrink overflow-y-auto overscroll-contain px-inset-lg py-stack-xl sm:px-inset-2xl";
