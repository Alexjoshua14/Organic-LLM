/**
 * End-of-turn scoring for the voice experiment (COA-924). Two policies decide when the speaker
 * has finished, pause by pause:
 *
 * - **Silence**: end the turn once silence reaches a threshold (Speak runs `server_vad`; its
 *   silence setting is left at the default, editable here because it is unverified).
 * - **Jev**: Jev answers p(done) on the transcript as it streams. End the turn when that answer
 *   says done and it has landed during the silence; otherwise hold until a longer fallback.
 *
 * Pure: inputs are the pause, its label and when Jev's answer landed.
 */

export type PauseLabel = "mid" | "done";

export type PauseInput = {
  label: PauseLabel;
  /** How long the speaker stayed silent; null when they stopped for good. */
  pauseMs: number | null;
  /** Jev's p(done) for the transcript up to this pause, or null if none landed. */
  probability: number | null;
  /** When that answer landed, ms after the pause began (0 when it was already there). */
  landedMs: number | null;
};

export type PolicyResult = {
  /** Ms after the pause began that the policy ends the turn; null when it does not. */
  endsAtMs: number | null;
  /** Ended a finished turn, or held through a mid-thought pause. */
  correct: boolean;
};

export type TurnEndConfig = {
  silenceMs: number;
  /** Jev policy's fallback when Jev does not call the turn done. */
  fallbackMs: number;
  threshold: number;
};

function within(pauseMs: number | null, atMs: number): boolean {
  return pauseMs == null || atMs < pauseMs;
}

function result(label: PauseLabel, endsAtMs: number | null): PolicyResult {
  return { endsAtMs, correct: label === "done" ? endsAtMs != null : endsAtMs == null };
}

export function scoreSilence(pause: PauseInput, config: TurnEndConfig): PolicyResult {
  return result(pause.label, within(pause.pauseMs, config.silenceMs) ? config.silenceMs : null);
}

export function scoreJev(pause: PauseInput, config: TurnEndConfig): PolicyResult {
  const landed = pause.landedMs != null && pause.probability != null;

  if (landed && pause.probability! >= config.threshold && within(pause.pauseMs, pause.landedMs!)) {
    return result(pause.label, pause.landedMs);
  }

  return result(pause.label, within(pause.pauseMs, config.fallbackMs) ? config.fallbackMs : null);
}

export type PolicySummary = {
  scored: number;
  accuracy: number | null;
  /** Mid-thought pauses where the policy would have cut the speaker off. */
  cuts: number;
  /** Mean ms from the end of a finished turn to the policy ending it. */
  meanEndMs: number | null;
};

export function summarize(results: { label: PauseLabel; result: PolicyResult }[]): PolicySummary {
  const done = results.filter((r) => r.label === "done" && r.result.endsAtMs != null);

  return {
    scored: results.length,
    accuracy: results.length
      ? results.filter((r) => r.result.correct).length / results.length
      : null,
    cuts: results.filter((r) => r.label === "mid" && r.result.endsAtMs != null).length,
    meanEndMs: done.length
      ? done.reduce((sum, r) => sum + (r.result.endsAtMs ?? 0), 0) / done.length
      : null,
  };
}
