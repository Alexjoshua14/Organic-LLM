"use client";

import type { PerfTrace } from "./trace-store";
import type { PerfDurationName, PerfPhaseName } from "./journeys";
import type { SpeakBackgroundMetric } from "@/lib/speak/background-metrics";

import {
  PERF_BUILD_PATTERN,
  PERF_CLS_PRECISION,
  PERF_MAX_EVENTS_PER_BATCH,
  PERF_MAX_MS,
  PERF_REPORTABLE_PHASES,
  PerfEventSchema,
  PerfTimingSchema,
  type PerfTiming,
  perfRouteTemplate,
  perfTriggerKind,
  type PerfConnection,
  type PerfDevice,
  type PerfEvent,
} from "./events";
import { PERF_CLS_PHASE } from "./journeys";
import { isLayoutReportingAllowed, isPerfReportingAllowed } from "./enabled";
import { addVoiceSpan } from "./voice-trace";

/**
 * Sends finished journeys to the server as anonymous timings. Everything leaving the browser is
 * built here from the allow-listed fields in `events.ts`; mark `detail` objects, raw paths and
 * trigger strings are never read. The reporter does nothing on the interaction path: it runs
 * after a journey has already completed, never throws, and sends in batches when the tab hides.
 */

const INGEST_URL = "/api/perf/ingest";
// Drain while there is still space in the browser's shared keepalive pool.
const FLUSH_AT = PERF_MAX_EVENTS_PER_BATCH * 2;
const IDLE_FLUSH_MS = 30_000;

export type PerfReportContext = {
  /** `location.pathname` at completion — the destination, templated before use. */
  pathname: string;
  device: PerfDevice;
  conn: PerfConnection;
  build: string;
};

const clampMs = (value: number) => Math.min(PERF_MAX_MS, Math.max(0, Math.round(value)));

/** Pure: a completed trace → the validated events that may be sent. */
export function toPerfEvents(trace: PerfTrace, ctx: PerfReportContext): PerfTiming[] {
  if (trace.status !== "complete" || trace.headlineMs == null || trace.headlinePhase == null) {
    return [];
  }
  // A journey that ran in a hidden tab, or went stale, measures the browser rather than the app.
  if (trace.tainted) return [];

  const base = {
    journey: trace.journey,
    route: perfRouteTemplate(ctx.pathname),
    trigger: perfTriggerKind(trace.trigger),
    device: ctx.device,
    conn: ctx.conn,
    build: ctx.build,
  } as const;
  const candidates: unknown[] = [
    { ...base, kind: "journey", phase: trace.headlinePhase, ms: clampMs(trace.headlineMs) },
  ];
  const seen = new Set<string>();

  for (const m of trace.marks) {
    if (seen.has(m.name) || !PERF_REPORTABLE_PHASES.includes(m.name) || !Number.isFinite(m.t)) {
      continue;
    }
    seen.add(m.name);
    candidates.push({ ...base, kind: "phase", phase: m.name, ms: clampMs(m.t) });
  }

  for (const phase of trace.serverPhases) {
    if (seen.has(phase.name) || !PERF_REPORTABLE_PHASES.includes(phase.name)) continue;
    if (!Number.isFinite(phase.ms)) continue;
    seen.add(phase.name);
    candidates.push({ ...base, kind: "phase", phase: phase.name, ms: clampMs(phase.ms) });
  }

  for (const duration of trace.durations ?? []) {
    if (seen.has(duration.name) || !PERF_REPORTABLE_PHASES.includes(duration.name)) continue;
    if (!Number.isFinite(duration.ms)) continue;
    seen.add(duration.name);
    candidates.push({ ...base, kind: "phase", phase: duration.name, ms: clampMs(duration.ms) });
  }

  const events: PerfTiming[] = [];

  for (const candidate of candidates) {
    const parsed = PerfTimingSchema.safeParse(candidate);

    if (parsed.success) events.push(parsed.data);
  }

  return events;
}

function readContext(): PerfReportContext | null {
  if (typeof window === "undefined") return null;

  const rawBuild = process.env.NEXT_PUBLIC_APP_VERSION ?? "";
  const connection = (navigator as Navigator & { connection?: { effectiveType?: string } })
    .connection;
  const effective = connection?.effectiveType;
  const conn: PerfConnection =
    effective === "slow-2g" || effective === "2g" || effective === "3g" || effective === "4g"
      ? effective
      : "unknown";

  return {
    pathname: window.location.pathname,
    device: window.matchMedia?.("(max-width: 767px)").matches ? "mobile" : "desktop",
    conn,
    build: PERF_BUILD_PATTERN.test(rawBuild) ? rawBuild : "0.0.0",
  };
}

let queue: PerfEvent[] = [];
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let listening = false;

function send(events: PerfEvent[]): void {
  const body = JSON.stringify({ events });

  try {
    if (typeof navigator.sendBeacon === "function") {
      const queued = navigator.sendBeacon(
        INGEST_URL,
        new Blob([body], { type: "application/json" })
      );

      if (queued) return;
    }
    void fetch(INGEST_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      keepalive: true,
    }).catch(() => {});
  } catch {
    // Metrics are best effort; never surface a failure to the user.
  }
}

/** Sends everything queued, in batches within the server's limit. */
export function flushPerfReports(): void {
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  if (queue.length === 0) return;

  const pending = queue;

  queue = [];
  if (!isPerfReportingAllowed()) return;

  // Voice ingestion has its own migration. An older database must still accept navigation data.
  const navigation = pending.filter(({ journey }) => journey !== "speak-background");
  const voice = pending.filter(({ journey }) => journey === "speak-background");

  for (const batch of [navigation, voice]) {
    for (let i = 0; i < batch.length; i += PERF_MAX_EVENTS_PER_BATCH) {
      send(batch.slice(i, i + PERF_MAX_EVENTS_PER_BATCH));
    }
  }
}

/** Drops anything waiting to be sent, e.g. the moment someone turns metrics off. */
export function clearPerfReportQueue(): void {
  queue = [];
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
}

function ensureListeners(): void {
  if (listening || typeof document === "undefined") return;
  listening = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushPerfReports();
  });
  window.addEventListener("pagehide", flushPerfReports);
}

// The request cap is per batch, not per journey. A detailed trace may span batches.
function enqueue(events: PerfEvent[]) {
  if (!events.length) return;
  queue.push(...events);
  ensureListeners();
  if (document.visibilityState === "hidden" || queue.length >= FLUSH_AT) {
    // INP and LCP may arrive in the same event that flushed the earlier timings.
    queueMicrotask(flushPerfReports);
  } else {
    idleTimer ??= setTimeout(flushPerfReports, IDLE_FLUSH_MS);
  }
}

/** Report a late, standalone measurement without attaching it to an unrelated active trace. */
export function reportPerfPhase(
  context: Pick<PerfEvent, "journey" | "route" | "trigger">,
  phase: PerfPhaseName | PerfDurationName | typeof PERF_CLS_PHASE,
  value: number
): void {
  try {
    if (!isPerfReportingAllowed() || !Number.isFinite(value) || value < 0) return;
    if (phase === PERF_CLS_PHASE && !isLayoutReportingAllowed()) return;
    const ctx = readContext();

    if (!ctx) return;
    const result = PerfEventSchema.safeParse({
      ...context,
      kind: "phase",
      phase,
      device: ctx.device,
      conn: ctx.conn,
      build: ctx.build,
      ...(phase === PERF_CLS_PHASE
        ? { cls: Number(value.toFixed(PERF_CLS_PRECISION)) }
        : { ms: clampMs(value) }),
    });

    if (result.success) enqueue([result.data]);
  } catch {
    // Telemetry is always best effort.
  }
}

/** Called once per completed journey. Cheap, synchronous, and silent on any failure. */
export function reportPerfTrace(trace: PerfTrace): void {
  try {
    if (!isPerfReportingAllowed()) return;

    const ctx = readContext();

    if (!ctx) return;

    enqueue(toPerfEvents(trace, ctx));
  } catch {
    // Metrics are best effort.
  }
}

/** Independent voice spans can overlap navigation and can run with the tab hidden. */
export function reportSpeakBackgroundTiming(phase: SpeakBackgroundMetric, ms: number): void {
  try {
    if (!isPerfReportingAllowed() || !Number.isFinite(ms) || ms < 0) return;
    addVoiceSpan(phase, clampMs(ms));

    const ctx = readContext();

    if (!ctx) return;
    const parsed = PerfEventSchema.safeParse({
      kind: "phase",
      journey: "speak-background",
      phase,
      route: perfRouteTemplate(ctx.pathname),
      trigger: "other",
      build: ctx.build,
      device: ctx.device,
      conn: ctx.conn,
      ms: clampMs(ms),
    });

    if (parsed.success) enqueue([parsed.data]);
  } catch {
    // Voice continues when metrics are unavailable.
  }
}
