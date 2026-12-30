import { isEditableEventTarget } from "./is-editable-event-target";

/**
 * How far from the end a reader can stop and still be carried along by a growing thread. One
 * mouse wheel notch (100px in Chromium) stays inside, with room for the little that following
 * trails a reply; a second notch leaves.
 */
export const NEAR_END_PX = 160;

/**
 * A reader moving up is done once this long passes without another step. Shorter, and someone
 * leaving one wheel notch or key press at a time would be pulled back between them.
 */
export const SETTLE_LEAVING_MS = 500;

/** A reader moving down is on their way back, so this only has to outlast the scroll itself. */
export const SETTLE_RETURNING_MS = 100;

const SCROLL_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

type Follower = {
  isFollowing: () => boolean;
  start: () => void;
  stop: () => void;
};

/**
 * Resumes following when the thread grows below a reader who stopped near its end.
 *
 * `use-stick-to-bottom` lets go on any upward movement, however small, and skips scroll events
 * that land while the thread is growing, so a reader back near the end of a reply often stayed
 * let go. This only reacts to scrolling the reader did, and never moves a thread that isn't
 * growing.
 *
 * Returns a function that stops watching.
 */
export function followNearEnd(
  scroller: HTMLElement,
  content: HTMLElement,
  follower: Follower
): () => void {
  const measureGap = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;

  /** Distance from the end where the reader stopped. Growth since then doesn't count. */
  let stoppedGap: number | null = null;
  let position = scroller.scrollTop;
  let lastActive = -Infinity;
  let settled = true;
  let settleMs = SETTLE_LEAVING_MS;
  let touching = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const readerIsMoving = () => touching || performance.now() - lastActive < SETTLE_LEAVING_MS;

  const isSelecting = () => {
    const selection = scroller.ownerDocument.getSelection();

    return Boolean(selection && !selection.isCollapsed && scroller.contains(selection.anchorNode));
  };

  const resumeIfNear = () => {
    if (stoppedGap === null || stoppedGap > NEAR_END_PX || !settled || touching) return;
    if (follower.isFollowing() || isSelecting()) return;
    // Only growth below the reader widens the gap; earlier messages loading above don't.
    if (measureGap() <= stoppedGap + 1) return;

    stoppedGap = null;
    follower.start();
  };

  const keepActive = () => {
    lastActive = performance.now();
    settled = false;
    clearTimeout(timer);
    timer = setTimeout(() => {
      settled = true;
      resumeIfNear();
    }, settleMs);
  };

  const onInput = () => {
    if (!readerIsMoving()) {
      stoppedGap = measureGap();
      settleMs = SETTLE_LEAVING_MS;
    }
    keepActive();
  };

  const onScroll = () => {
    const moved = scroller.scrollTop - position;

    position += moved;

    if (!readerIsMoving()) {
      // Something else, such as a link to a message, moved the thread up on purpose.
      if (moved < -1) stoppedGap = null;

      return;
    }

    const gap = measureGap();

    if (follower.isFollowing()) {
      // Shorter content also moves the position up, but leaves it at the end.
      if (moved >= -1 || gap <= 1) return;
      follower.stop();
    }

    stoppedGap = gap;
    if (moved) settleMs = moved < 0 ? SETTLE_LEAVING_MS : SETTLE_RETURNING_MS;
    keepActive();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (SCROLL_KEYS.has(event.key) && !isEditableEventTarget(event.target)) onInput();
  };

  // Only the scrollbar reports the scroller itself; a click on a message reports the message.
  const onPointerDown = (event: PointerEvent) => {
    if (event.target === scroller) onInput();
  };

  const onTouch = (event: TouchEvent) => {
    // Only the first touch starts a new measurement. Growth under a resting finger isn't distance.
    if (touching) keepActive();
    else {
      onInput();
      // A programmatic scroll during touchstart can cancel the browser's drag before even
      // its first scroll event. Let the finger take over before the follower writes again.
      if (event.touches.length > 0 && follower.isFollowing()) follower.stop();
    }
    touching = event.touches.length > 0;
  };

  const page = scroller.ownerDocument;
  const passive = { passive: true };
  const touches = ["touchstart", "touchmove", "touchend", "touchcancel"] as const;
  const growth = new ResizeObserver(resumeIfNear);

  growth.observe(content);
  scroller.addEventListener("scroll", onScroll, passive);
  scroller.addEventListener("wheel", onInput, passive);
  scroller.addEventListener("pointerdown", onPointerDown);
  touches.forEach((type) => scroller.addEventListener(type, onTouch, passive));
  // The browser scrolls the last region clicked, so the key press may not come from inside it.
  page.addEventListener("keydown", onKeyDown);

  return () => {
    clearTimeout(timer);
    growth.disconnect();
    scroller.removeEventListener("scroll", onScroll);
    scroller.removeEventListener("wheel", onInput);
    scroller.removeEventListener("pointerdown", onPointerDown);
    touches.forEach((type) => scroller.removeEventListener(type, onTouch));
    page.removeEventListener("keydown", onKeyDown);
  };
}
