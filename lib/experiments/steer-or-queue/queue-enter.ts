/**
 * Which keydown is the "queue" label. CoreInput's composer is a Tiptap contenteditable
 * (`role="textbox"`) with a hidden form textarea beside it; a plain Enter in either holds the
 * draft while a reply streams. Modified Enter is steer (or a newline), and an IME confirm is not
 * a keypress of ours.
 */

/** The editable surfaces a plain Enter can come from. */
export const COMPOSER_FIELD_SELECTOR = 'textarea, [role="textbox"], [contenteditable="true"]';

export type EnterKeyEvent = {
  key: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  isComposing?: boolean;
  target: unknown;
};

function inComposerField(target: unknown): boolean {
  const closest = (target as { closest?: unknown } | null)?.closest;

  return typeof closest === "function" && Boolean(closest.call(target, COMPOSER_FIELD_SELECTOR));
}

/** True for an unmodified Enter, outside IME composition, from the composer's editor or field. */
export function isQueueEnter(event: EnterKeyEvent): boolean {
  if (event.key !== "Enter" || event.isComposing) return false;
  if (event.shiftKey || event.metaKey || event.ctrlKey || event.altKey) return false;

  return inComposerField(event.target);
}
