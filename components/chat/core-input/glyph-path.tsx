"use client";

import type { MotionValue } from "framer-motion";

import { useLayoutEffect, useRef } from "react";

/** These paths only follow existing motion values. No per-stroke gesture or layout tracking. */
export function GlyphPath({
  d,
  opacity,
}: {
  d: MotionValue<string>;
  opacity?: MotionValue<number>;
}) {
  const path = useRef<SVGPathElement>(null);

  useLayoutEffect(() => {
    const element = path.current;

    if (!element) return;
    const stopDrawing = d.on("change", (value) => element.setAttribute("d", value));
    const stopFading = opacity?.on("change", (value) => {
      element.style.opacity = String(value);
    });

    return () => {
      stopDrawing();
      stopFading?.();
    };
  }, [d, opacity]);

  return <path ref={path} d={d.get()} style={opacity ? { opacity: opacity.get() } : undefined} />;
}
