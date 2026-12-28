"use client";

import { useState, useEffect, useRef } from "react";

const START_NUMBER = 0;

export function Flipboard({
  durationMs = 750,
  targetNumber = 70,
}: {
  durationMs?: number;
  targetNumber?: number;
}) {
  const finger = useFlipboardNumber(targetNumber, durationMs);

  return (
    <div>
      <p> {finger} </p>
    </div>
  );
}

export function useFlipboardNumber(
  targetNumber: number,
  durationMs: number,
  mode: "replay" | "increment" = "replay"
) {
  const [finger, setFinger] = useState(mode === "increment" ? targetNumber : START_NUMBER);
  const displayed = useRef(finger);
  const immediate = durationMs <= 0 || (mode === "increment" && targetNumber < finger);

  useEffect(() => {
    if (immediate || (mode === "increment" && targetNumber === displayed.current + 1)) {
      displayed.current = targetNumber;
      setFinger(targetNumber);

      return;
    }
    const start = mode === "increment" ? displayed.current : START_NUMBER;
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
  }, [targetNumber, durationMs, mode, immediate]);

  return immediate ? targetNumber : finger;
}
