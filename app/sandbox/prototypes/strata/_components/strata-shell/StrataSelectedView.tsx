"use client";

import { useLayoutEffect, useRef, useState } from "react";

import { VoiceBarSurface } from "@/components/voice/voice-bar-surface";
import { cn } from "@/lib/utils";

const REDUCED_TRANSPARENCY = "(prefers-reduced-transparency: reduce), (prefers-contrast: more)";

/**
 * The FluidGlass lens behind the selected view. One lens moves between the buttons, because a lens
 * per button would start a new WebGL renderer on every switch. Only `transform` animates: animating
 * the width would rebuild the glass on every frame.
 */
export function StrataSelectedView({
  view,
  reduceMotion,
}: {
  view: string;
  reduceMotion: boolean | null;
}) {
  const lens = useRef<HTMLSpanElement>(null);
  const [solid, setSolid] = useState(true);

  useLayoutEffect(() => {
    const element = lens.current;
    const nav = element?.parentElement;

    if (!element || !nav) return;
    const place = () => {
      const button = nav.querySelector<HTMLElement>('[aria-pressed="true"]');

      if (!button) return;
      element.style.width = `${button.offsetWidth}px`;
      element.style.transform = `translateX(${button.offsetLeft}px)`;
    };

    place();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(place);

    observer.observe(nav);

    return () => observer.disconnect();
  }, [view]);

  useLayoutEffect(() => {
    const query = window.matchMedia(REDUCED_TRANSPARENCY);
    const sync = () => setSolid(query.matches);

    sync();
    query.addEventListener("change", sync);

    return () => query.removeEventListener("change", sync);
  }, []);

  return (
    <span
      ref={lens}
      aria-hidden
      className={cn(
        "pointer-events-none absolute left-0 isolate h-11 overflow-hidden rounded-xl",
        !reduceMotion && "transition-transform duration-200 ease-out"
      )}
      data-strata-selected-view=""
    >
      {/* Without motion the glass would hold a still of the place it left, so use the CSS glass. */}
      <VoiceBarSurface glass={!solid && !reduceMotion} />
      {/* The glass shows the moving page. This keeps the label readable and leaves the rim clear. */}
      <span className="absolute inset-1 rounded-lg bg-background/80 blur-xs" />
    </span>
  );
}
