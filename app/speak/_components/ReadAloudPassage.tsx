"use client";

import type { AlignmentData } from "@/lib/schemas/tts";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownToLine } from "lucide-react";

import { READ_ALOUD_TEXT, READ_ALOUD_TEXT_AREA } from "./read-aloud-type";

import { glass } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

/**
 * The band of the reading view the spoken word may move through before the view follows it,
 * as fractions of the view's height from its top. Keeps the eye line steady instead of
 * scrolling on every word.
 */
const FOLLOW_BAND_TOP = 0.2;
const FOLLOW_BAND_BOTTOM = 0.7;

const MANUAL_SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);

/**
 * The passage being read. It fills the Read aloud frame where the editor was, with the same
 * type and padding, so starting to read never moves the text; it scrolls on its own.
 *
 * Spoken text is full strength, the current word is lit, upcoming text stays readable. The view
 * follows the spoken word; scrolling by hand stops following until "Follow narration" is pressed,
 * so the reader is never yanked away from what they are looking at.
 *
 * Highlighting splits the text into three runs (spoken, current, upcoming) instead of one span
 * per character, so a 4,000-character passage re-renders three nodes per time update.
 */
export function ReadAloudPassage({
  text,
  alignment,
  activeIndices,
  reduceMotion,
}: {
  text: string;
  alignment: AlignmentData | null;
  activeIndices: Set<number>;
  reduceMotion: boolean;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const currentRef = useRef<HTMLSpanElement>(null);
  const [following, setFollowing] = useState(true);

  // Alignment characters are what was actually spoken (after speech-tag processing), so when
  // timing exists the highlighted text is built from them, as the karaoke caption does.
  const characters = alignment?.characters ?? null;
  const range = useMemo(() => {
    if (!characters || activeIndices.size === 0) return null;
    let start = Infinity;
    let end = -1;

    for (const index of activeIndices) {
      start = Math.min(start, index);
      end = Math.max(end, index);
    }

    return { start, end };
  }, [activeIndices, characters]);

  const spokenText = characters ? characters.join("") : text;
  const before = range ? spokenText.slice(0, range.start) : null;
  const current = range ? spokenText.slice(range.start, range.end + 1) : null;
  const after = range ? spokenText.slice(range.end + 1) : null;

  // New passage: start at the top and follow again. Declared before the follow effect so,
  // when both run together, the spoken word wins.
  useEffect(() => {
    setFollowing(true);
    scrollerRef.current?.scrollTo?.({ top: 0 });
  }, [text]);

  useEffect(() => {
    if (!following || !range) return;
    const el = currentRef.current;
    const scroller = scrollerRef.current;

    if (!el || !scroller) return;
    const box = el.getBoundingClientRect();
    const view = scroller.getBoundingClientRect();

    // Only move when the spoken word leaves the middle band of the view.
    if (
      box.top >= view.top + view.height * FOLLOW_BAND_TOP &&
      box.bottom <= view.top + view.height * FOLLOW_BAND_BOTTOM
    )
      return;
    el.scrollIntoView?.({ block: "center", behavior: reduceMotion ? "auto" : "smooth" });
  }, [following, range, reduceMotion]);

  // Scrolling by hand (wheel, touch, scroll keys) hands the view back to the reader.
  useEffect(() => {
    const scroller = scrollerRef.current;

    if (!scroller) return;
    const stop = () => setFollowing(false);
    const onKey = (event: KeyboardEvent) => {
      if (MANUAL_SCROLL_KEYS.has(event.key)) stop();
    };

    scroller.addEventListener("wheel", stop, { passive: true });
    scroller.addEventListener("touchmove", stop, { passive: true });
    scroller.addEventListener("keydown", onKey);

    return () => {
      scroller.removeEventListener("wheel", stop);
      scroller.removeEventListener("touchmove", stop);
      scroller.removeEventListener("keydown", onKey);
    };
  }, []);

  return (
    <div className="relative flex min-h-0 shrink flex-col">
      <div
        ref={scrollerRef}
        aria-label="Passage being read"
        className={cn("organic-focus", READ_ALOUD_TEXT_AREA)}
        role="region"
        // Focusable so keyboard users can scroll a long passage.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region
        tabIndex={0}
      >
        <p className={cn("whitespace-pre-wrap", READ_ALOUD_TEXT)}>
          {range ? (
            <>
              <span>{before}</span>
              <span ref={currentRef} className="rounded-sm bg-foreground/15 text-foreground">
                {current}
              </span>
              <span className="text-foreground/70">{after}</span>
            </>
          ) : (
            spokenText
          )}
        </p>
      </div>
      {!following && range ? (
        <button
          className={cn(
            glass({ opaque: true, border: "all" }),
            "organic-focus organic-lumen-interactive absolute bottom-stack-md left-1/2 flex min-h-11 -translate-x-1/2 items-center gap-inline-sm rounded-full px-inset-lg text-sm font-medium text-foreground shadow-lg"
          )}
          type="button"
          onClick={() => setFollowing(true)}
        >
          <ArrowDownToLine aria-hidden className="size-4" />
          Follow narration
        </button>
      ) : null}
    </div>
  );
}
