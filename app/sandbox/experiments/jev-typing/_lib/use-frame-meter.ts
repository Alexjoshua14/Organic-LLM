"use client";

import { useEffect, useRef } from "react";

/** A frame gap past this is a dropped-frame stall you can feel. */
const LONG_FRAME_MS = 50;
/** How far back the input-delay readout looks. */
const INPUT_WINDOW_MS = 5_000;

export type FrameMeter = {
  /** Frames painted in the last second. */
  fps: number;
  /** Frame gaps over {@link LONG_FRAME_MS} this session. */
  longFrames: number;
  /** Worst keyboard event duration (input delay + handlers + paint) in the last 5 s, if any
   * crossed the browser's 16 ms reporting floor. */
  inputMaxMs: number | null;
};

/**
 * Measures paint health without touching React state: a rAF loop and an Event Timing observer
 * write into a ref, which the dashboard reads on its own tick.
 */
export function useFrameMeter() {
  const meter = useRef<FrameMeter>({ fps: 0, longFrames: 0, inputMaxMs: null });

  useEffect(() => {
    const frames: number[] = [];
    let last = performance.now();
    let frameId = requestAnimationFrame(function tick(now) {
      if (now - last > LONG_FRAME_MS) meter.current.longFrames += 1;
      last = now;
      frames.push(now);
      while (frames.length && frames[0] <= now - 1000) frames.shift();
      meter.current.fps = frames.length;
      frameId = requestAnimationFrame(tick);
    });

    // Restart the gap clock when the tab comes back, so a hidden tab doesn't count as a stall.
    const onVisible = () => {
      last = performance.now();
    };

    document.addEventListener("visibilitychange", onVisible);

    const inputs: { at: number; ms: number }[] = [];
    let observer: PerformanceObserver | null = null;

    try {
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (
            entry.name.startsWith("key") ||
            entry.name === "input" ||
            entry.name === "beforeinput"
          ) {
            inputs.push({ at: entry.startTime, ms: entry.duration });
          }
        }
      });
      observer.observe({
        type: "event",
        durationThreshold: 16,
        buffered: false,
      } as PerformanceObserverInit);
    } catch {
      observer = null;
    }

    const prune = window.setInterval(() => {
      const cutoff = performance.now() - INPUT_WINDOW_MS;

      while (inputs.length && inputs[0].at < cutoff) inputs.shift();
      meter.current.inputMaxMs = inputs.length ? Math.max(...inputs.map((i) => i.ms)) : null;
    }, 250);

    return () => {
      cancelAnimationFrame(frameId);
      document.removeEventListener("visibilitychange", onVisible);
      observer?.disconnect();
      window.clearInterval(prune);
    };
  }, []);

  return meter;
}
