"use client";

import { useState, useEffect, useRef } from "react";

const START_NUMBER = 0;

export function Flipboard({
  durationMs = 750,
  targetNumber = 70,
  startNumber = START_NUMBER,
  inline = false,
}: {
  durationMs?: number;
  targetNumber?: number;
  startNumber?: number;
  /** Sits inside a sentence, and counts on from the number it shows when the target changes. */
  inline?: boolean;
}) {
  const [finger, setFinger] = useState(durationMs > 0 ? startNumber : targetNumber);
  const shown = useRef(finger);

  useEffect(() => {
    const startedAt = performance.now();
    const from = inline ? shown.current : startNumber;
    const distance = targetNumber - from;
    let frameId: number;

    function tick(now: number) {
      const progress =
        durationMs > 0 ? Math.min(Math.max((now - startedAt) / durationMs, 0), 1) : 1;

      shown.current = from + Math.trunc(distance * progress);
      setFinger(shown.current);

      if (progress < 1 && distance !== 0) frameId = requestAnimationFrame(tick);
    }

    frameId = requestAnimationFrame(tick);

    return () => cancelAnimationFrame(frameId);
  }, [targetNumber, durationMs, startNumber, inline]);

  if (inline) return <span>{finger}</span>;

  return (
    <div>
      <p> {finger} </p>
    </div>
  );
}
