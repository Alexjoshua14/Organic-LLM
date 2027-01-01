/**
 * The follower's own state. While `resizeDifference` is set it ignores scroll events, so a scroll
 * the browser made to fit a new size is not taken for the reader's.
 */
type Follower = { isAtBottom: boolean; scrollTop: number; resizeDifference: number };

/** How much of the content fits on screen: the scroller's height less the content's padding. */
function visibleRoom(scroller: HTMLElement, content: HTMLElement) {
  const { paddingTop, paddingBottom } = getComputedStyle(content);

  return scroller.clientHeight - (parseFloat(paddingTop) || 0) - (parseFloat(paddingBottom) || 0);
}

/**
 * Keeps the end of a followed thread in view when the space around it changes, as it does when a
 * composer grows with its draft.
 *
 * `use-stick-to-bottom` only watches the content's own height. A scroller that gets shorter, or a
 * content that gets more padding, leaves that height alone, so the last lines slid under the
 * composer. A reader who has scrolled away is never moved.
 *
 * Returns a function that stops watching.
 */
export function keepEndInView(
  scroller: HTMLElement,
  content: HTMLElement,
  follower: Follower
): () => void {
  if (typeof ResizeObserver === "undefined") return () => {};
  let room = visibleRoom(scroller, content);
  let lastTop = follower.isAtBottom ? follower.scrollTop : 0;

  const observer = new ResizeObserver(() => {
    const next = visibleRoom(scroller, content);
    const lost = room - next;
    const previousTop = lastTop;

    room = next;
    lastTop = follower.isAtBottom ? follower.scrollTop : 0;
    if (lost === 0 || !follower.isAtBottom) return;
    if (lost > 0) {
      // WebKit can clamp scrollTop during a brief collapse and skip that resize notification.
      // Anchor to the last observed position or any progress the reply has made since then.
      follower.scrollTop = Math.max(previousTop, lastTop) + lost;
      lastTop = follower.scrollTop;
    }
    // The follower clears its own mark once a content resize has settled; this one is ours.
    if (follower.resizeDifference !== 0) return;
    follower.resizeDifference = lost;
    requestAnimationFrame(() => {
      setTimeout(() => {
        if (follower.resizeDifference === lost) follower.resizeDifference = 0;
      }, 1);
    });
  });

  observer.observe(scroller);
  observer.observe(content, { box: "border-box" });

  return () => observer.disconnect();
}
