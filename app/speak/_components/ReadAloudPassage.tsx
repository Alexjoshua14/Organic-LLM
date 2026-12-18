"use client";

import type { AlignmentData } from "@/lib/schemas/tts";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownToLine } from "lucide-react";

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
 * The passage being read, on an opaque reading surface that scrolls on its own.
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
  passageLabel,
  reduceMotion,
}: {
  text: string;
  alignment: AlignmentData | null;
  activeIndices: Set<number>;
  passageLabel: string | null;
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

  // New passage: start at the top and follow again.
  useEffect(() => {
    setFollowing(true);
    scrollerRef.current?.scrollTo?.({ top: 0 });
  }, [text]);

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
    <div
      className={cn(
        glass({ opaque: true, border: "all" }),
        "relative flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl"
      )}
    >
      {passageLabel ? (
        <p className="shrink-0 border-b border-border/50 px-inset-lg py-stack-sm text-sm font-medium text-foreground/80 sm:px-inset-xl">
          {passageLabel}
        </p>
      ) : null}
      <div
        ref={scrollerRef}
        aria-label="Passage being read"
        className="organic-focus min-h-0 flex-1 overflow-y-auto overscroll-contain px-inset-lg py-stack-xl sm:px-inset-xl"
        role="region"
        // Focusable so keyboard users can scroll a long passage.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- scrollable region
        tabIndex={0}
      >
        <p className="whitespace-pre-wrap font-commissioner text-lg font-light leading-relaxed text-foreground sm:text-xl">
          {range ? (
            <>
              <span>{before}</span>
              <span ref={currentRef} className="rounded-sm bg-foreground/[0.14] text-foreground">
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
            "organic-focus absolute bottom-stack-md left-1/2 flex min-h-11 -translate-x-1/2 items-center gap-inline-sm rounded-full px-inset-lg text-sm font-medium text-foreground shadow-lg"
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
