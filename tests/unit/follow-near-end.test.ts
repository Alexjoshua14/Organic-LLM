import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test";

import {
  followNearEnd,
  NEAR_END_PX,
  SETTLE_LEAVING_MS,
  SETTLE_RETURNING_MS,
} from "@/lib/dom/follow-near-end";

const VIEW = 600;
const START = 3000;

const OriginalResizeObserver = globalThis.ResizeObserver;
let reportGrowth = () => {};

beforeAll(() => {
  globalThis.ResizeObserver = class {
    constructor(callback: ResizeObserverCallback) {
      reportGrowth = () => callback([], this as ResizeObserver);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as typeof ResizeObserver;
});
afterAll(() => {
  globalThis.ResizeObserver = OriginalResizeObserver;
});

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

let scroller: HTMLElement;
let height: number;
let top: number;
let following: boolean;
let resumed: number;
let stopWatching: () => void;

beforeEach(() => {
  scroller = document.createElement("div");
  const content = document.createElement("div");

  content.textContent = "A reply";
  scroller.append(content);
  document.body.append(scroller);
  height = START;
  top = START - VIEW;
  following = true;
  resumed = 0;
  Object.defineProperties(scroller, {
    scrollHeight: { get: () => height },
    clientHeight: { get: () => VIEW },
    scrollTop: { get: () => top },
  });
  stopWatching = followNearEnd(scroller, content, {
    isFollowing: () => following,
    start: () => {
      following = true;
      resumed += 1;
    },
    stop: () => {
      following = false;
    },
  });
});

afterEach(() => {
  stopWatching();
  scroller.remove();
});

/** The thread moves without the reader touching anything. */
function move(gap: number) {
  top = height - VIEW - gap;
  scroller.dispatchEvent(new Event("scroll"));
}

function readerScrolls(gap: number) {
  scroller.dispatchEvent(new Event("wheel"));
  move(gap);
}

function grow(pixels: number) {
  height += pixels;
  reportGrowth();
}

test("the band includes its own edge and ends one pixel past it", async () => {
  readerScrolls(NEAR_END_PX + 1);
  expect(following).toBe(false);
  await pause(SETTLE_LEAVING_MS + 50);
  grow(40);
  expect(resumed).toBe(0);

  readerScrolls(NEAR_END_PX);
  await pause(SETTLE_RETURNING_MS + 50);
  grow(40);
  expect(resumed).toBe(1);
});

test("growth while the reader is still settling doesn't count against them", async () => {
  readerScrolls(NEAR_END_PX - 20);
  grow(400);
  expect(resumed).toBe(0);
  // Resumes by itself, in case that was the last of the reply.
  await pause(SETTLE_LEAVING_MS + 50);
  expect(resumed).toBe(1);
});

test("a nearby reader isn't moved while the thread is idle or grows above them", async () => {
  readerScrolls(60);
  await pause(SETTLE_LEAVING_MS + 50);
  expect(resumed).toBe(0);

  height += 500;
  top += 500;
  reportGrowth();
  expect(resumed).toBe(0);
});

test("a scroll the reader didn't make is left alone", async () => {
  following = false;
  move(50);
  grow(40);
  expect(resumed).toBe(0);

  readerScrolls(40);
  await pause(SETTLE_LEAVING_MS + 50);
  // A link to an earlier message.
  move(900);
  grow(40);
  expect(resumed).toBe(0);
});

test("a finger resting on the thread holds it in place", async () => {
  const touch = (type: string, count: number) =>
    scroller.dispatchEvent(Object.assign(new Event(type), { touches: Array(count).fill({}) }));

  touch("touchstart", 1);
  // A spring that keeps writing while a finger is down can cancel the first drag.
  expect(following).toBe(false);
  move(60);
  await pause(SETTLE_LEAVING_MS + 50);
  grow(40);
  expect(resumed).toBe(0);

  touch("touchend", 0);
  await pause(SETTLE_LEAVING_MS + 50);
  expect(resumed).toBe(1);
});

test("selected text is kept in place", async () => {
  readerScrolls(60);
  document.getSelection()?.selectAllChildren(scroller.firstElementChild!);
  await pause(SETTLE_LEAVING_MS + 50);
  grow(40);
  expect(resumed).toBe(0);

  document.getSelection()?.removeAllRanges();
  grow(40);
  expect(resumed).toBe(1);
});
