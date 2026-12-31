import type { CSSProperties } from "react";

const HEIGHT = "--arcadia-composer-height";

/** The elements that use the height, and the scroller between two of them. */
const USERS = ".composer-clearance, .composer-clearance > .conversation-scroll";

/**
 * For an element that uses the height and can mount after the composer reported it, such as the
 * jump button. Inline, because WebKit can lay out a stylesheet's `inherit` with an old height.
 */
export const INHERIT_COMPOSER_HEIGHT = { [HEIGHT]: "inherit" } as CSSProperties;

/**
 * Publishes the height of a composer floating over its thread, or withdraws it with null.
 *
 * Writes it to each element that uses it, not only to `chat`. The property isn't inherited, and
 * WebKit reuses an element's cached style when only the parent's value changed: the thread then
 * kept no room for the composer, and its last reply ended underneath. An element's own inline
 * value is never cached that way.
 */
export function publishComposerHeight(chat: HTMLElement, height: number | null): void {
  for (const element of [chat, ...chat.querySelectorAll<HTMLElement>(USERS)]) {
    if (height === null) element.style.removeProperty(HEIGHT);
    else element.style.setProperty(HEIGHT, `${height}px`);
  }
}
