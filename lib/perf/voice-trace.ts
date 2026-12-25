import type { SpeakBackgroundMetric } from "@/lib/speak/background-metrics";

import { SPEAK_BACKGROUND_METRICS } from "@/lib/speak/background-metrics";

// Deliberately independent from the aggregate queue. This local developer capture never
// leaves the tab, persists nothing and only starts on explicit action in the admin panel.
export const MAX_VOICE_SPANS = 64;
const CAPTURE_MS = 120_000;

type VoiceSpan = {
  phase: SpeakBackgroundMetric;
  start: number;
  end: number;
  ms: number;
};
type Capture = { recording: boolean; spans: VoiceSpan[] };

const EMPTY: Capture = { recording: false, spans: [] };
const subscribers = new Set<() => void>();
let current = EMPTY;
let allowed = false;

export const isVoiceTraceAllowed = () => allowed;
export const noVoiceTrace = () => false;

export function setVoiceTraceAllowed(next: boolean) {
  if (allowed === next) return;
  allowed = next;
  clearTimeout(timer);
  publish(EMPTY);
}
let started = 0;
let timer: ReturnType<typeof setTimeout> | undefined;

function publish(next: Capture) {
  current = next;
  for (const subscriber of subscribers) subscriber();
}

export const getVoiceTrace = () => current;
export const getEmptyVoiceTrace = () => EMPTY;

export function subscribeVoiceTrace(onChange: () => void) {
  subscribers.add(onChange);

  return () => {
    subscribers.delete(onChange);
  };
}

export function clearVoiceTrace() {
  clearTimeout(timer);
  if (current !== EMPTY) publish(EMPTY);
}

export function stopVoiceTrace() {
  clearTimeout(timer);
  if (current.recording) publish({ ...current, recording: false });
}

export function startVoiceTrace() {
  if (!allowed) return;
  clearTimeout(timer);
  started = performance.now();
  timer = setTimeout(stopVoiceTrace, CAPTURE_MS);
  publish({ recording: true, spans: [] });
}

export function addVoiceSpan(phase: SpeakBackgroundMetric, ms: number) {
  if (
    !allowed ||
    !current.recording ||
    !Number.isFinite(ms) ||
    ms < 0 ||
    !SPEAK_BACKGROUND_METRICS.includes(phase)
  )
    return;
  const end = Math.round(performance.now() - started);

  if (end > CAPTURE_MS) {
    stopVoiceTrace();

    return;
  }

  const span = { phase, start: Math.max(0, end - ms), end, ms };
  const spans = [...current.spans, span].slice(-MAX_VOICE_SPANS);

  publish({ recording: true, spans });
}
