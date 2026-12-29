import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { act, cleanup } from "@testing-library/react";

import { render } from "../helpers/render";

import {
  Conversation,
  ConversationContent,
} from "@/components/third-party/ai-elements/conversation";

/**
 * Safari keeps an element's scroll position in whole screen pixels and exposes it as a whole
 * number, cutting off the fraction on every read and every write (`Element::scrollTop` and
 * `setScrollTop` in WebKit). Away from 100% zoom, writing back a position just read moves the
 * thread up, so a follower that adds a little to what it reads bounces and never arrives.
 */
const VIEW = 700;
const START = 4000;

const OriginalResizeObserver = globalThis.ResizeObserver;
const observers = new Set<(height: number) => void>();
const reportHeight = (height: number) => observers.forEach((report) => report(height));

beforeAll(() => {
  globalThis.ResizeObserver = class {
    report: (height: number) => void;
    constructor(callback: ResizeObserverCallback) {
      this.report = (height) =>
        callback([{ contentRect: { height } } as ResizeObserverEntry], this as ResizeObserver);
    }
    observe() {
      observers.add(this.report);
    }
    unobserve() {}
    disconnect() {
      observers.delete(this.report);
    }
  } as typeof ResizeObserver;
});

afterEach(() => {
  cleanup();
  METRICS.forEach((name, index) =>
    Object.defineProperty(Element.prototype, name, originals[index]!)
  );
});
afterAll(() => {
  globalThis.ResizeObserver = OriginalResizeObserver;
});

const pause = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

const METRICS = ["scrollHeight", "clientHeight", "scrollTop"] as const;
const originals = METRICS.map((name) => Object.getOwnPropertyDescriptor(Element.prototype, name)!);

/** Give every element Safari's scroll arithmetic at `zoom`. Heights are in CSS pixels. */
function emulateSafari(zoom: number) {
  const native = { height: START, screenTop: 0, screenTops: [] as number[] };
  const furthest = () => Math.trunc((native.height - VIEW) * zoom);

  Object.defineProperties(Element.prototype, {
    scrollHeight: { configurable: true, get: () => native.height },
    clientHeight: { configurable: true, get: () => VIEW },
    scrollTop: {
      configurable: true,
      // WebKit adds one before scaling back down from a zoom above 100%.
      get: () => Math.trunc((native.screenTop + (zoom > 1 ? 1 : 0)) / zoom + 0.01),
      set: (next: number) => {
        native.screenTop = Math.max(0, Math.min(Math.trunc(Math.trunc(next) * zoom), furthest()));
        native.screenTops.push(native.screenTop);
      },
    },
  });

  return { native, furthest };
}

async function openThread(zoom: number) {
  const emulated = emulateSafari(zoom);
  const view = render(
    <Conversation>
      <ConversationContent>Reply</ConversationContent>
    </Conversation>
  );
  const scroller = view.container.querySelector(".conversation-scroll") as HTMLElement;

  act(() => reportHeight(START));
  await pause(80);

  return { ...emulated, scroller };
}

for (const zoom of [0.85, 0.9, 1.15]) {
  test(`at ${Math.round(zoom * 100)}% zoom in Safari, following only moves forward and then rests`, async () => {
    const { native, furthest } = await openThread(zoom);

    native.screenTops = [];
    native.height += 120;
    act(() => reportHeight(native.height));
    await pause(1400);

    const tops = native.screenTops;
    const backward = tops.filter((top, index) => index > 0 && top < tops[index - 1]!).length;

    expect(backward).toBe(0);
    expect(furthest() - native.screenTop).toBeLessThanOrEqual(3);

    native.screenTops = [];
    await pause(200);
    expect(native.screenTops).toEqual([]);
  });
}

test("the first follow frame does not undo a native adjustment at 85% zoom", async () => {
  const { native, scroller, furthest } = await openThread(0.85);

  // Zoom can reposition the scroller without a JS write. The animation's first tick adds
  // zero to this rounded reading. Writing it back costs a physical pixel in WebKit.
  native.height += 4;
  native.screenTop = furthest();
  const start = native.screenTop;

  native.screenTops = [];
  scroller.scrollTop += 0;

  expect(native.screenTop).toBe(start);
  expect(native.screenTops).toEqual([]);
});

test("a reader who scrolls up in Safari at 85% zoom is left where they stopped", async () => {
  const { native, scroller } = await openThread(0.85);

  native.screenTop -= 400;
  const stopped = native.screenTop;

  act(() => {
    scroller.dispatchEvent(new Event("scroll"));
  });
  await pause(20);
  expect(scroller.scrollTop).toBe(Math.trunc(stopped / 0.85 + 0.01));

  native.height += 300;
  act(() => reportHeight(native.height));
  await pause(200);
  expect(native.screenTop).toBe(stopped);
});
