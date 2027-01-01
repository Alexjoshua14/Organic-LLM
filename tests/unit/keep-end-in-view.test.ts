import { afterEach, beforeEach, expect, test } from "bun:test";

import { keepEndInView } from "@/lib/dom/keep-end-in-view";

const OriginalResizeObserver = globalThis.ResizeObserver;
let reportResize: () => void;
let disconnect: () => void;
let height: number;
let follower: { isAtBottom: boolean; scrollTop: number; resizeDifference: number };

beforeEach(() => {
  globalThis.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) {
      reportResize = () => callback([], this);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  height = 400;
  follower = { isAtBottom: true, scrollTop: 1000, resizeDifference: 0 };
  const scroller = document.createElement("div");
  const content = document.createElement("div");

  scroller.append(content);
  Object.defineProperty(scroller, "clientHeight", { get: () => height });
  disconnect = keepEndInView(scroller, content, follower);
});

afterEach(() => {
  disconnect();
  globalThis.ResizeObserver = OriginalResizeObserver;
});

test("a collapsed composer can clamp the scroll position between resize deliveries", () => {
  // Clearing the draft removes one line. The browser keeps the thread at its end.
  height = 424;
  follower.scrollTop = 976;
  reportResize();

  // WebKit fits another 40 while the controls unstack, then the next paste grows
  // the dock by 64 before the observer sees that intermediate size.
  follower.scrollTop = 936;
  height = 400;
  reportResize();
  expect(follower.scrollTop).toBe(1000);
});

test("an advancing reply keeps its progress when the composer grows", () => {
  follower.scrollTop = 1050;
  height -= 24;
  reportResize();
  expect(follower.scrollTop).toBe(1074);
});

test("a reader who left the end keeps their position through both size changes", () => {
  follower.isAtBottom = false;
  follower.scrollTop = 500;
  height += 64;
  reportResize();
  height -= 64;
  reportResize();
  expect(follower.scrollTop).toBe(500);
  expect(follower.resizeDifference).toBe(0);
});
