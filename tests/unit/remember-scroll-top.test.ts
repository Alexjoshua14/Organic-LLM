import { expect, test } from "bun:test";

import { rememberScrollTop } from "@/lib/dom/remember-scroll-top";

/** A scroller that keeps whole pixels only and can reach 300. */
function roundingScroller() {
  const element = document.createElement("div");
  let position = 0;
  const proto = Object.create(Object.getPrototypeOf(element), {
    scrollHeight: { get: () => 1000 },
    clientHeight: { get: () => 700 },
    scrollTop: {
      get: () => position,
      set: (next: number) => {
        position = Math.max(0, Math.min(Math.trunc(next), 300));
      },
    },
  });

  Object.setPrototypeOf(element, proto);

  return { element, scrollByReader: (next: number) => (position = next) };
}

test("small steps add up although the browser drops the fraction", () => {
  const { element } = roundingScroller();

  rememberScrollTop(element);
  for (let step = 0; step < 10; step += 1) element.scrollTop += 0.5;

  expect(element.scrollTop).toBe(5);
});

test("reports the browser's position once the reader scrolls", () => {
  const { element, scrollByReader } = roundingScroller();

  rememberScrollTop(element);
  element.scrollTop = 120.8;
  expect(element.scrollTop).toBe(120.8);
  scrollByReader(90);
  expect(element.scrollTop).toBe(90);
});

test("never claims a position past either end", () => {
  const { element } = roundingScroller();

  rememberScrollTop(element);
  element.scrollTop = 302;
  expect(element.scrollTop).toBe(300);
  element.scrollTop = 5000;
  expect(element.scrollTop).toBe(300);
  element.scrollTop = -2;
  expect(element.scrollTop).toBe(0);
});

test("gives the browser's own property back", () => {
  const { element } = roundingScroller();
  const restore = rememberScrollTop(element);

  element.scrollTop = 10.5;
  restore();
  expect(element.scrollTop).toBe(10);
});
