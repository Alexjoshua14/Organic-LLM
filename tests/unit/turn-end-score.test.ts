import { describe, expect, test } from "bun:test";

import { scoreJev, scoreSilence, summarize } from "@/lib/experiments/turn-end/score";

const config = { silenceMs: 500, fallbackMs: 2_000, threshold: 0.7 };

describe("turn end scoring", () => {
  test("silence cuts a long mid-thought pause; Jev holds when it says not done", () => {
    const pause = { label: "mid" as const, pauseMs: 900, probability: 0.2, landedMs: 0 };

    expect(scoreSilence(pause, config)).toEqual({ endsAtMs: 500, correct: false });
    expect(scoreJev(pause, config)).toEqual({ endsAtMs: null, correct: true });
  });

  test("Jev ends a finished turn as soon as its answer lands", () => {
    const pause = { label: "done" as const, pauseMs: null, probability: 0.9, landedMs: 120 };

    expect(scoreJev(pause, config)).toEqual({ endsAtMs: 120, correct: true });
    expect(scoreSilence(pause, config)).toEqual({ endsAtMs: 500, correct: true });
  });

  test("an answer landing after the speaker resumed does not count", () => {
    const pause = { label: "mid" as const, pauseMs: 300, probability: 0.9, landedMs: 400 };

    expect(scoreJev(pause, config)).toEqual({ endsAtMs: null, correct: true });
  });

  test("a doubtful Jev falls back to the long silence", () => {
    const pause = { label: "done" as const, pauseMs: null, probability: 0.4, landedMs: 50 };

    expect(scoreJev(pause, config).endsAtMs).toBe(2_000);
  });

  test("summaries count cut-offs and mean reply delay", () => {
    const summary = summarize([
      { label: "mid", result: { endsAtMs: 500, correct: false } },
      { label: "done", result: { endsAtMs: 100, correct: true } },
      { label: "done", result: { endsAtMs: 300, correct: true } },
    ]);

    expect(summary).toEqual({ scored: 3, accuracy: 2 / 3, cuts: 1, meanEndMs: 200 });
  });
});
