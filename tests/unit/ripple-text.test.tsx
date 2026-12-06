import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, cleanup, render, waitFor } from "@testing-library/react";

import {
  RippleText,
  RippleTextEntrance,
  RippleTextScope,
  useRippleTextGate,
  useRippleTextQuiet,
} from "@/components/design-system/ripple-text";
import {
  RIPPLE_TEXT_SEEN_LIMIT,
  createRippleTextGate,
  quietRippleText,
  rippleTextIsNew,
  rippleTextTailStart,
  seeRippleText,
  segmentGraphemes,
} from "@/components/design-system/ripple-text-gate";
import {
  RIPPLE_TEXT_ACTIVE_MS,
  RIPPLE_TEXT_COOLING_MS,
  RIPPLE_TEXT_ENTRANCE_MS,
  RIPPLE_TEXT_REVEAL_MS,
  RIPPLE_TEXT_WAVE_CAP_MS,
  rippleTextBatchMs,
  rippleTextStaggerMs,
} from "@/components/design-system/ripple-text-timing";

describe("graphemes", () => {
  test("an emoji sequence, a flag and a combining accent each stay one grapheme", () => {
    expect(segmentGraphemes("a👨‍👩‍👧🇯🇵é")).toEqual(["a", "👨‍👩‍👧", "🇯🇵", "é"]);
    expect(segmentGraphemes("")).toEqual([]);
  });

  test("without Intl.Segmenter it splits by code point, never inside a surrogate pair", () => {
    expect(segmentGraphemes("é🇯", null)).toEqual(["e", "́", "🇯"]);
  });

  test("a stream keeps what is shown and ripples only the tail", () => {
    expect(rippleTextTailStart(["H", "e"], ["H", "e", "y"])).toBe(2);
    expect(rippleTextTailStart([], ["H"])).toBe(0);
    // An accent that arrives after its letter regrows the last grapheme, so that one is new.
    expect(rippleTextTailStart(["a", "e"], segmentGraphemes("aé!"))).toBe(1);
    expect(rippleTextTailStart(["H", "e"], ["Y", "o"])).toBeNull();
    expect(rippleTextTailStart(["H", "e", "y"], ["H", "e"])).toBeNull();
  });
});

describe("timing", () => {
  test("a long line staggers faster so the wave keeps within its cap", () => {
    expect(rippleTextStaggerMs(10)).toBe(10);
    expect(rippleTextStaggerMs(10, "chat")).toBe(5);
    expect(rippleTextStaggerMs(1)).toBe(0);
    expect(rippleTextStaggerMs(201) * 200).toBeLessThanOrEqual(RIPPLE_TEXT_WAVE_CAP_MS);
  });

  test("an entrance and the longest wave settle before the line returns to plain text", () => {
    const longest = rippleTextBatchMs(10_000, "status", RIPPLE_TEXT_ENTRANCE_MS);

    expect(longest).toBe(
      RIPPLE_TEXT_ENTRANCE_MS + RIPPLE_TEXT_WAVE_CAP_MS + RIPPLE_TEXT_REVEAL_MS + RIPPLE_TEXT_COOLING_MS
    );
    expect(longest).toBeLessThan(RIPPLE_TEXT_ACTIVE_MS);
  });
});

describe("gate", () => {
  test("only an unseen key ripples, once armed, with the tab showing and outside a quiet spell", () => {
    const gate = createRippleTextGate();

    expect(rippleTextIsNew(gate, "a", 0, false)).toBe(false);
    gate.armed = true;
    expect(rippleTextIsNew(gate, "a", 0, false)).toBe(true);
    expect(rippleTextIsNew(gate, "a", 0, true)).toBe(false);
    seeRippleText(gate, "a");
    expect(rippleTextIsNew(gate, "a", 0, false)).toBe(false);

    quietRippleText(gate, 100);
    expect(rippleTextIsNew(gate, "b", 100 + RIPPLE_TEXT_ACTIVE_MS - 1, false)).toBe(false);
    expect(rippleTextIsNew(gate, "b", 100 + RIPPLE_TEXT_ACTIVE_MS, false)).toBe(true);
    expect(rippleTextIsNew(null, "b", 0, false)).toBe(false);
  });

  test("it forgets the oldest key past its limit", () => {
    const gate = createRippleTextGate();

    for (let index = 0; index <= RIPPLE_TEXT_SEEN_LIMIT; index += 1) seeRippleText(gate, `${index}`);
    expect(gate.seen.size).toBe(RIPPLE_TEXT_SEEN_LIMIT);
    expect(gate.seen.has("0")).toBe(false);
    expect(gate.seen.has(`${RIPPLE_TEXT_SEEN_LIMIT}`)).toBe(true);
  });
});

describe("RippleText", () => {
  const matchMedia = window.matchMedia;
  let reduced = false;

  beforeEach(() => {
    reduced = false;
    window.matchMedia = ((query: string) =>
      ({ media: query, matches: reduced }) as unknown as MediaQueryList) as typeof matchMedia;
  });

  afterEach(() => {
    cleanup();
    window.matchMedia = matchMedia;
  });

  let quietView: () => void = () => {};

  function Quiet() {
    quietView = useRippleTextQuiet();

    return null;
  }

  function Lab({
    ready = true,
    text,
    rippleKey,
    shown = true,
    entering,
  }: {
    ready?: boolean;
    text: string;
    rippleKey?: string;
    shown?: boolean;
    entering?: string;
  }) {
    const gate = useRippleTextGate(ready);
    const line = <RippleText rippleKey={rippleKey} text={text} />;

    return (
      <RippleTextScope gate={gate}>
        <Quiet />
        {shown ? (
          entering ? (
            <RippleTextEntrance entranceKey={entering}>{line}</RippleTextEntrance>
          ) : (
            line
          )
        ) : null}
      </RippleTextScope>
    );
  }

  const glyphs = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(".ripple-text-glyph")];
  const delay = (glyph: HTMLElement) => glyph.style.getPropertyValue("--ripple-delay");

  test("the first data, before and as the surface is ready, shows plain", () => {
    const view = render(<Lab ready={false} text="Loading" />);

    view.rerender(<Lab ready text="Loaded" />);
    expect(glyphs(view.container)).toHaveLength(0);
    expect(view.container.textContent).toBe("Loaded");
  });

  test("a line that arrives while watching ripples once; the same line again stays plain", () => {
    const view = render(<Lab text="Received" />);

    view.rerender(<Lab text="Queued" />);
    expect(glyphs(view.container).map((glyph) => glyph.textContent)).toEqual([
      "Q",
      "u",
      "e",
      "u",
      "e",
      "d",
    ]);
    // Screen readers get the line once; the glyphs are hidden from them.
    expect(view.container.querySelector(".sr-only")?.textContent).toBe("Queued");
    expect(view.container.querySelector("[aria-hidden]")?.contains(glyphs(view.container)[0]!)).toBe(
      true
    );

    // A remount, as a tab switch does, and an identical delivery stay plain.
    view.rerender(<Lab shown={false} text="Queued" />);
    view.rerender(<Lab text="Queued" />);
    expect(glyphs(view.container)).toHaveLength(0);
    expect(view.container.textContent).toBe("Queued");
  });

  test("a stable stream ripples new text before and after the preceding batch settles", async () => {
    const view = render(<Lab shown={false} text="" />);

    view.rerender(<Lab rippleKey="stream" text="" />);
    view.rerender(<Lab rippleKey="stream" text="Hel" />);
    const first = glyphs(view.container);
    const delays = first.map(delay);

    view.rerender(<Lab rippleKey="stream" text="Hello" />);
    const next = glyphs(view.container);

    expect(next).toHaveLength(5);
    expect(next.slice(0, 3)).toEqual(first);
    expect(next.slice(0, 3).map(delay)).toEqual(delays);
    expect(next.slice(3).map(delay)).toEqual(["0ms", "10ms"]);

    await waitFor(() => expect(glyphs(view.container)).toHaveLength(0), {
      timeout: RIPPLE_TEXT_ACTIVE_MS * 2,
    });
    view.rerender(<Lab rippleKey="stream" text="Hello!" />);
    expect(glyphs(view.container).map((glyph) => glyph.textContent)).toEqual(["!"]);

    reduced = true;
    view.rerender(<Lab rippleKey="stream" text="Hello! Ready." />);
    expect(glyphs(view.container)).toHaveLength(0);
    expect(view.container.querySelector(".sr-only")?.textContent).toBe("Hello! Ready.");
  });

  test("a rippled line settles to plain text and keeps one copy for screen readers", async () => {
    const view = render(<Lab text="Received" />);

    view.rerender(<Lab text="Writing a reply" />);
    expect(glyphs(view.container).length).toBeGreaterThan(0);
    await waitFor(() => expect(glyphs(view.container)).toHaveLength(0), {
      timeout: RIPPLE_TEXT_ACTIVE_MS * 2,
    });
    expect(view.container.querySelector(".sr-only")?.textContent).toBe("Writing a reply");
    expect(view.container.querySelector("[aria-hidden]")?.textContent).toBe("Writing a reply");
  });

  test("reduced motion, a quiet view and a line outside any scope show plain at once", () => {
    const view = render(<Lab text="Received" />);

    reduced = true;
    view.rerender(<Lab text="Queued" />);
    expect(glyphs(view.container)).toHaveLength(0);
    expect(view.container.textContent).toBe("Queued");

    reduced = false;
    act(() => quietView());
    view.rerender(<Lab text="Routing" />);
    expect(glyphs(view.container)).toHaveLength(0);

    const bare = render(<RippleText text="Alone" />);

    expect(glyphs(bare.container)).toHaveLength(0);
    expect(bare.container.textContent).toBe("Alone");
  });

  test("a container that arrives enters first, then its text ripples", () => {
    const view = render(<Lab shown={false} text="Row" />);

    view.rerender(<Lab entering="turn:row" text="Row" />);
    const entrance = view.container.querySelector("[data-ripple-entrance]");
    const [first] = glyphs(view.container);

    expect(entrance).not.toBeNull();
    expect(Number.parseFloat(delay(first!))).toBeGreaterThan(0);
    expect(Number.parseFloat(delay(first!))).toBeLessThanOrEqual(RIPPLE_TEXT_ENTRANCE_MS);
  });
});
