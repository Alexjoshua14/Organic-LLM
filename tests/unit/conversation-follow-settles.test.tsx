import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { act, cleanup } from "@testing-library/react";

import { render } from "../helpers/render";

import {
  Conversation,
  ConversationContent,
} from "@/components/third-party/ai-elements/conversation";

/**
 * Measured in Chromium at 85% zoom: the rounded heights put the end at 2363, while the browser
 * could only scroll to 2362.94. The follower asked for 2363 on every idle frame.
 */
const SCROLL_HEIGHT = 3229;
const CLIENT_HEIGHT = 865;
const FURTHEST_SCROLL_TOP = 2362.9412;

const OriginalResizeObserver = globalThis.ResizeObserver;
let reportHeight = (_height: number) => {};

beforeAll(() => {
  globalThis.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) {
      reportHeight = (height) =>
        callback([{ contentRect: { height } } as ResizeObserverEntry], this as ResizeObserver);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as typeof ResizeObserver;
});

afterEach(cleanup);
afterAll(() => {
  globalThis.ResizeObserver = OriginalResizeObserver;
});

const pause = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

test("following settles when rounding puts the end past the furthest scroll position", async () => {
  const view = render(
    <Conversation>
      <ConversationContent>Reply</ConversationContent>
    </Conversation>
  );
  const scroller = view.container.querySelector(".conversation-scroll") as HTMLElement;
  let position = 0;
  let writes = 0;

  Object.defineProperties(scroller, {
    scrollHeight: { value: SCROLL_HEIGHT },
    clientHeight: { value: CLIENT_HEIGHT },
    scrollTop: {
      get: () => position,
      set: (next: number) => {
        writes += 1;
        position = Math.min(next, FURTHEST_SCROLL_TOP);
      },
    },
  });

  act(() => reportHeight(SCROLL_HEIGHT));
  await pause(100);

  // Still follows to the end, within the pixel and a bit that rounding costs.
  expect(FURTHEST_SCROLL_TOP - position).toBeLessThan(2);

  writes = 0;
  await pause(100);
  expect(writes).toBe(0);
});
