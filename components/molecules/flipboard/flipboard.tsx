"use client";

import type { ReactNode } from "react";

import { useState, useEffect, useRef } from "react";

const START_NUMBER = 0;

export function Flipboard({
  durationMs = 750,
  targetNumber = 70,
  startNumber = START_NUMBER,
  format,
  className,
}: {
  durationMs?: number;
  targetNumber?: number;
  /** Where the count starts. A running total passes its previous target to count on from it. */
  startNumber?: number;
  /** Renders the current integer, e.g. micro-dollars as `$0.0012`. */
  format?: (value: number) => ReactNode;
  className?: string;
}) {
  const finger = useFlipboardNumber(targetNumber, durationMs, "replay", startNumber);

  if (format) return <span className={className}>{format(finger)}</span>;

  return (
    <div className={className}>
      <p> {finger} </p>
    </div>
  );
}

export function useFlipboardNumber(
  targetNumber: number,
  durationMs: number,
  mode: "replay" | "increment" = "replay",
  startNumber = START_NUMBER
) {
  const [finger, setFinger] = useState(mode === "increment" ? targetNumber : startNumber);
  const displayed = useRef(finger);
  const immediate = durationMs <= 0 || (mode === "increment" && targetNumber < finger);

  useEffect(() => {
    if (immediate || (mode === "increment" && targetNumber === displayed.current + 1)) {
      displayed.current = targetNumber;
      setFinger(targetNumber);
      return;
    }
    const start = mode === "increment" ? displayed.current : startNumber;
    const distance = targetNumber - start;
    if (mode === "increment" && !distance) return;
    const startedAt = performance.now();
    let frameId: number;

    function tick(now: number) {
      const progress =
        durationMs > 0 ? Math.min(Math.max((now - startedAt) / durationMs, 0), 1) : 1;

      displayed.current = start + Math.trunc(distance * progress);
      setFinger(displayed.current);

      if (progress < 1 && distance !== 0) frameId = requestAnimationFrame(tick);
    }

    frameId = requestAnimationFrame(tick);

    return () => cancelAnimationFrame(frameId);
  }, [targetNumber, durationMs, mode, startNumber, immediate]);

  return immediate ? targetNumber : finger;
}
