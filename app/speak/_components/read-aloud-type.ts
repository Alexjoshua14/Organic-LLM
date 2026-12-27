/**
 * Shared by the Read aloud editor and the passage being read, so pressing Start swaps one for
 * the other in place: same frame, same padding, same type. The text never jumps.
 */
export const READ_ALOUD_TEXT =
  "font-commissioner text-lg font-light leading-relaxed text-foreground sm:text-xl";

/** The one scroller inside the frame: it alone grows, so the playback bar never leaves the screen. */
export const READ_ALOUD_TEXT_AREA =
  "min-h-0 w-full flex-1 overflow-y-auto overscroll-contain px-inset-lg py-stack-xl sm:px-inset-2xl";
