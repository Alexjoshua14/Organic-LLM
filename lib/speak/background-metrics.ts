import { PERF_DURATIONS, PERF_PHASES, SPEAK_TOOL_METRICS } from "@/lib/perf/journeys";

export const SPEAK_BACKGROUND_METRICS = [
  PERF_PHASES.speakCaptured,
  PERF_PHASES.speakRejected,
  PERF_PHASES.speakFailed,
  PERF_PHASES.speakInterrupted,
  PERF_DURATIONS.speakWorklet,
  PERF_DURATIONS.speakAttach,
  PERF_DURATIONS.speakRestore,
  PERF_DURATIONS.speakSetup,
  PERF_DURATIONS.speakLearn,
  PERF_DURATIONS.speakHandoff,
  PERF_DURATIONS.speakResponse,
  PERF_DURATIONS.speakPlayback,
  PERF_DURATIONS.speakTool,
  ...SPEAK_TOOL_METRICS,
] as const;

export type SpeakBackgroundMetric = (typeof SPEAK_BACKGROUND_METRICS)[number];

export function backgroundToolMetric(name: string): SpeakBackgroundMetric {
  return (
    SPEAK_TOOL_METRICS.find((metric) => metric === `speak:tool:${name}`) ?? PERF_DURATIONS.speakTool
  );
}
