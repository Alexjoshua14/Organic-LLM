import { expect, test } from "bun:test";

import { createCaptionTipController } from "@/components/settings/caption-tip-controller";
import {
  CAPTION_CLOSE_GRACE_MS,
  CAPTION_HANDOFF_MS,
  CAPTION_INTENTIONAL_HOVER_MS,
} from "@/components/settings/caption-tip-timing";

function fakeClock() {
  let now = 1_000;
  const timers = new Map<ReturnType<typeof setTimeout>, { fn: () => void; due: number }>();
  let nextId = 1;

  return {
    now: () => now,
    setTimeout(fn: () => void, ms: number) {
      const id = nextId++ as unknown as ReturnType<typeof setTimeout>;

      timers.set(id, { fn, due: now + ms });

      return id;
    },
    clearTimeout(id: ReturnType<typeof setTimeout>) {
      timers.delete(id);
    },
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of [...timers.entries()]) {
        if (timer.due <= now) {
          timers.delete(id);
          timer.fn();
        }
      }
    },
  };
}

test("hover opens only after the intentional pause", () => {
  const clock = fakeClock();
  const tip = createCaptionTipController(clock);

  tip.pointerEnter("a");
  clock.advance(CAPTION_INTENTIONAL_HOVER_MS - 1);
  expect(tip.getSnapshot().activeId).toBeNull();
  clock.advance(1);
  expect(tip.getSnapshot()).toEqual({ activeId: "a", reason: "hover" });
});

test("warm handoff opens a sibling without another full intentional wait", () => {
  const clock = fakeClock();
  const tip = createCaptionTipController(clock);

  tip.pointerEnter("a");
  clock.advance(CAPTION_INTENTIONAL_HOVER_MS);
  expect(tip.getSnapshot().activeId).toBe("a");

  tip.pointerLeave("a");
  tip.pointerEnter("b");
  clock.advance(CAPTION_HANDOFF_MS - 1);
  expect(tip.getSnapshot().activeId).toBe("a");
  clock.advance(1);
  expect(tip.getSnapshot()).toEqual({ activeId: "b", reason: "hover" });
});

test("only one caption is active, including across a handoff", () => {
  const clock = fakeClock();
  const tip = createCaptionTipController(clock);
  const seen: Array<string | null> = [];

  tip.subscribe(() => seen.push(tip.getSnapshot().activeId));
  tip.open("a", "pin");
  tip.open("b", "pin");
  expect(tip.getSnapshot().activeId).toBe("b");
  expect(seen).toEqual(["a", "b"]);
});

test("close grace keeps a hover tip until the pointer can reach it", () => {
  const clock = fakeClock();
  const tip = createCaptionTipController(clock);

  tip.pointerEnter("a");
  clock.advance(CAPTION_INTENTIONAL_HOVER_MS);
  tip.pointerLeave("a");
  clock.advance(CAPTION_CLOSE_GRACE_MS - 1);
  tip.hold("a");
  clock.advance(500);
  expect(tip.getSnapshot().activeId).toBe("a");
  tip.pointerLeave("a");
  clock.advance(CAPTION_CLOSE_GRACE_MS);
  expect(tip.getSnapshot().activeId).toBeNull();
});

test("focus and pin open immediately and ignore the hover delay", () => {
  const clock = fakeClock();
  const tip = createCaptionTipController(clock);

  tip.open("a", "focus");
  expect(tip.getSnapshot()).toEqual({ activeId: "a", reason: "focus" });
  tip.close("a");
  tip.pointerEnter("b");
  tip.open("b", "pin");
  expect(tip.getSnapshot()).toEqual({ activeId: "b", reason: "pin" });
});

test("a fast pass over another label closes the previous tip without opening a second", () => {
  const clock = fakeClock();
  const tip = createCaptionTipController(clock);
  tip.open("first", "hover");
  tip.pointerLeave("first");
  tip.pointerEnter("second");
  tip.pointerLeave("second");
  clock.advance(CAPTION_CLOSE_GRACE_MS);
  expect(tip.getSnapshot().activeId).toBeNull();
  clock.advance(CAPTION_INTENTIONAL_HOVER_MS);
  expect(tip.getSnapshot().activeId).toBeNull();
});

test("a late pointer leave cannot dismiss the newer target", () => {
  const clock = fakeClock();
  const tip = createCaptionTipController(clock);
  tip.open("first", "hover");
  tip.pointerEnter("second");
  tip.pointerLeave("first");
  clock.advance(CAPTION_HANDOFF_MS);
  expect(tip.getSnapshot().activeId).toBe("second");
});

test("a pinned tip survives hover until explicitly dismissed", () => {
  const clock = fakeClock();
  const tip = createCaptionTipController(clock);
  tip.open("first", "pin");
  tip.pointerLeave("first");
  tip.pointerEnter("second");
  clock.advance(CAPTION_INTENTIONAL_HOVER_MS);
  expect(tip.getSnapshot()).toEqual({ activeId: "first", reason: "pin" });
});

test("returning to the first label cancels an unfinished handoff", () => {
  const clock = fakeClock();
  const tip = createCaptionTipController(clock);
  tip.open("first", "hover");
  tip.pointerEnter("second");
  tip.pointerEnter("first");
  clock.advance(CAPTION_HANDOFF_MS);
  expect(tip.getSnapshot().activeId).toBe("first");
});
