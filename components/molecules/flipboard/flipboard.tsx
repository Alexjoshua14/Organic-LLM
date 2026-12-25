"use client";

import { useState, useEffect } from "react";

const START_NUMBER = 0;

export function Flipboard({
  durationMs = 750,
  targetNumber = 70,
}: {
  durationMs?: number;
  targetNumber?: number;
}) {
  const [finger, setFinger] = useState(START_NUMBER);

  useEffect(() => {
    const startedAt = performance.now();
    const distance = targetNumber - START_NUMBER;
    let frameId: number;

    function tick(now: number) {
      const progress =
        durationMs > 0 ? Math.min(Math.max((now - startedAt) / durationMs, 0), 1) : 1;

      setFinger(START_NUMBER + Math.trunc(distance * progress));

      if (progress < 1 && distance !== 0) frameId = requestAnimationFrame(tick);
    }

    frameId = requestAnimationFrame(tick);

    return () => cancelAnimationFrame(frameId);
  }, [targetNumber, durationMs]);

  return (
    <div>
      <p> {finger} </p>
    </div>
  );
}
