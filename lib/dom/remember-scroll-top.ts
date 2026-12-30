/**
 * The most a browser moves a requested scroll position by rounding it. Safari cuts it to a whole
 * CSS pixel, then to a whole screen pixel, which at 50% zoom comes to just under three pixels.
 */
const ROUNDING_PX = 4;

function nativeScrollTop(element: HTMLElement): PropertyDescriptor | undefined {
  for (let proto = Object.getPrototypeOf(element); proto; proto = Object.getPrototypeOf(proto)) {
    const descriptor = Object.getOwnPropertyDescriptor(proto, "scrollTop");

    if (descriptor) return descriptor;
  }
}

/**
 * Makes `element.scrollTop` read back the position it was last given, until something else scrolls
 * it.
 *
 * Safari truncates `scrollTop` on every read and write, so away from 100% zoom, writing back what
 * was just read moves the content a pixel. An animation that adds a step to the current position
 * then loses ground each frame: the thread bounces a few pixels and never comes to rest.
 *
 * Returns a function that restores the browser's own property.
 */
export function rememberScrollTop(element: HTMLElement): () => void {
  const native = nativeScrollTop(element);

  if (!native?.get || !native.set) return () => {};

  const read = native.get.bind(element) as () => number;
  const write = native.set.bind(element);
  let requested = 0;
  let landed: number | null = null;

  const current = () => {
    const position = read();

    return position === landed ? requested : position;
  };

  Object.defineProperty(element, "scrollTop", {
    configurable: true,
    get: current,
    set(next: number) {
      // The first animation step has zero elapsed time. After a native scroll or zoom,
      // writing back the rounded reading would move WebKit one pixel in reverse.
      if (next === current()) return;
      write(next);
      landed = read();
      const end = Math.max(landed, element.scrollHeight - element.clientHeight);

      // Never past the end, and nothing further off than rounding can explain.
      requested = Math.abs(next - landed) < ROUNDING_PX ? Math.max(0, Math.min(next, end)) : landed;
    },
  });

  return () => {
    Reflect.deleteProperty(element, "scrollTop");
  };
}
