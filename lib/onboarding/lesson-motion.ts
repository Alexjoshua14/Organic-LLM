import { TIP_TIMING } from "./tip-timing";

/**
 * Timing for composer lessons. The values and their approved ranges live in
 * `docs/design/composer-onboarding.md`; change both together. Entrance and exit reuse the tip
 * values so every onboarding surface moves the same way.
 */
export const LESSON_MOTION = {
  /** The tab's entrance: opacity plus a short rise out from under the shell. */
  enterMs: TIP_TIMING.enterMs,
  /** Exit: opacity only, faster than the entrance. */
  exitMs: TIP_TIMING.exitMs,
  /** A keycap lights this long after the real key goes down, so it reads as an echo. */
  keycapEchoMs: 60,
  /** One pass of the cue on the control: two breaths, then it holds. */
  cueBreathMs: 2400,
  /** Rim brightness added above the control's own rest level at the top of a breath. */
  cueLift: 0.28,
  /** …and while it holds afterwards. */
  cueHold: 0.18,
  /** The completion sweep across the tab (transform only). */
  sweepMs: 720,
  /** How long the completion fact stays before the tab leaves. */
  factHoldMs: 2400,
  /** After a slip, how long the person may pause before the lesson appears. */
  slipPauseMs: 1500,
} as const;

export type LessonMotion = { readonly [K in keyof typeof LESSON_MOTION]: number };

/** CSS custom properties for the lesson tab, so CSS reads the same constants as TS. */
export function lessonMotionStyle(motion: LessonMotion = LESSON_MOTION): Record<string, string> {
  return {
    "--lesson-enter-ms": `${motion.enterMs}ms`,
    "--lesson-exit-ms": `${motion.exitMs}ms`,
    "--lesson-echo-ms": `${motion.keycapEchoMs}ms`,
    "--lesson-cue-ms": `${motion.cueBreathMs}ms`,
    "--lesson-cue-lift": String(motion.cueLift),
    "--lesson-cue-hold": String(motion.cueHold),
    "--lesson-sweep-ms": `${motion.sweepMs}ms`,
  };
}
