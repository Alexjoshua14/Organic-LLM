"use client";

import type { ReactNode } from "react";

import { useState, useEffect } from "react";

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
  const [finger, setFinger] = useState(startNumber);

  useEffect(() => {
    const startedAt = performance.now();
    const distance = targetNumber - startNumber;
    let frameId: number;

    function tick(now: number) {
      const progress =
        durationMs > 0 ? Math.min(Math.max((now - startedAt) / durationMs, 0), 1) : 1;

      setFinger(startNumber + Math.trunc(distance * progress));

      if (progress < 1 && distance !== 0) frameId = requestAnimationFrame(tick);
    }

    frameId = requestAnimationFrame(tick);

    return () => cancelAnimationFrame(frameId);
  }, [targetNumber, startNumber, durationMs]);

  if (format) return <span className={className}>{format(finger)}</span>;

  return (
    <div className={className}>
      <p> {finger} </p>
    </div>
  );
}
