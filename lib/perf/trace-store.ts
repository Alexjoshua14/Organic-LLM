"use client";

import type { PerfJourneyId } from "./journeys";

import {
  getPerfGeneration,
  isPerfCollecting,
  canInspectPerf,
  isPerfReportingAllowed,
} from "./enabled";
import { collectJourneyDurations, type PerfDurationValue } from "./measure";
import { PERF_DURATIONS, PERF_PHASES } from "./journeys";
import { perfRouteTemplate } from "./events";
import { reportPerfTrace } from "./report";

import { createLogger } from "@/lib/logger";

const logger = createLogger("lib/perf/trace-store.ts");

const TRACES_STORAGE_KEY = "ol:perf-traces";
const MAX_TRACES = 20;
/**
 * An interaction that takes longer than this was almost certainly not the interaction: the click
 * landed on the page already open, or the tab was parked. Such a journey is kept locally for the
 * HUD but never reported. (Cold loads are exempt: a slow network can genuinely take this long.)
 */
const STALE_JOURNEY_MS = 30_000;
/** Journeys that finish on a different page than they started on. */
const NAVIGATION_JOURNEYS: readonly PerfJourneyId[] = ["to-chat", "to-arcadia", "thread-switch"];

export type PerfTraceStatus = "active" | "complete" | "abandoned";

export type PerfClientMark = {
  name: string;
  t: number;
  detail?: Record<string, unknown>;
};

export type PerfServerPhase = {
  name: string;
  ms: number;
  source: "server";
};

export type PerfTrace = {
  id: string;
  journey: PerfJourneyId;
  trigger: string;
  startedAt: number;
  pathAtStart: string;
  marks: PerfClientMark[];
  serverPhases: PerfServerPhase[];
  /** Spans (ms) computed from the browser's timing entries when the journey completed. */
  durations?: PerfDurationValue[];
  headlineMs: number | null;
  headlinePhase: string | null;
  status: PerfTraceStatus;
  completedAt: number | null;
  /**
   * Set when something makes the number untrustworthy: the tab was hidden during the journey
   * (browsers throttle background tabs) or the journey went stale. Never reported.
   */
  tainted?: boolean;
};

type Listener = () => void;

let activeTrace: PerfTrace | null = null;
let pendingPaint: PerformanceObserver | undefined;
// Keep destination checks local and out of the exported trace.
let destination: string | undefined;
let shareGeneration: number | undefined;
let traceRing: PerfTrace[] = [];
const listeners = new Set<Listener>();

/** Stable reference for useSyncExternalStore — replaced only when trace state changes. */
let snapshot: { active: PerfTrace | null; traces: PerfTrace[] } = {
  active: null,
  traces: [],
};

function refreshSnapshot(): void {
  snapshot = { active: activeTrace, traces: traceRing };
}

function now(): number {
  return performance.now();
}

let visibilityWatched = false;

/** A journey that ran while the tab was hidden measures the browser's throttling, not the app. */
function watchVisibility(): void {
  if (visibilityWatched || typeof document === "undefined") return;
  visibilityWatched = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && activeTrace) activeTrace.tainted = true;
  });
}

function traceId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function emitUserTimingMark(journey: PerfJourneyId, phase: string): void {
  if (
    !canInspectPerf() ||
    typeof performance === "undefined" ||
    typeof performance.mark !== "function"
  )
    return;

  try {
    performance.mark(`ol:${journey}:${phase}`);
  } catch {
    // ignore duplicate or invalid marks
  }
}

function emitUserTimingMeasure(trace: PerfTrace): void {
  if (
    !canInspectPerf() ||
    typeof performance === "undefined" ||
    typeof performance.measure !== "function" ||
    trace.headlineMs == null
  ) {
    return;
  }

  const startMark = `ol:${trace.journey}:start`;
  const endMark = `ol:${trace.journey}:complete`;

  try {
    performance.mark(startMark, { startTime: trace.startedAt });
    performance.mark(endMark, { startTime: trace.startedAt + trace.headlineMs });
    performance.measure(`ol:${trace.journey}`, startMark, endMark);
  } catch {
    // ignore
  }
}

function logCompletion(trace: PerfTrace): void {
  // The console line carries the raw path, so it stays behind the local debug flag.
  if (!canInspectPerf()) return;

  logger.log(
    "complete",
    JSON.stringify({
      event: "perf_journey_complete",
      journey: trace.journey,
      trigger: trace.trigger,
      headlineMs: trace.headlineMs,
      headlinePhase: trace.headlinePhase,
      pathAtStart: trace.pathAtStart,
      marks: trace.marks.map((m) => ({ name: m.name, t: Math.round(m.t) })),
      serverPhases: trace.serverPhases,
      status: trace.status,
    })
  );
}

function persistTraces(): void {
  if (typeof window === "undefined" || !canInspectPerf()) return;

  try {
    sessionStorage.setItem(TRACES_STORAGE_KEY, JSON.stringify(traceRing));
  } catch {
    // ignore quota
  }
}

function loadTracesFromStorage(): void {
  if (typeof window === "undefined" || !canInspectPerf()) return;

  try {
    const raw = sessionStorage.getItem(TRACES_STORAGE_KEY);

    if (!raw) return;
    const parsed = JSON.parse(raw) as PerfTrace[];

    if (Array.isArray(parsed)) {
      // Traces can finish while access is being verified.
      const ids = new Set(traceRing.map((trace) => trace.id));

      traceRing = [...traceRing, ...parsed.filter((trace) => !ids.has(trace.id))].slice(
        0,
        MAX_TRACES
      );
    }
  } catch {
    traceRing = [];
  }
}

function notify(): void {
  refreshSnapshot();
  for (const listener of listeners) {
    listener();
  }
}

function resetActive(): void {
  pendingPaint?.disconnect();
  pendingPaint = undefined;
  activeTrace = null;
}

function finalizeActive(status: PerfTraceStatus): void {
  if (!activeTrace) return;

  activeTrace.status = status;
  activeTrace.completedAt = now();

  if (status === "complete" && activeTrace.headlineMs != null) {
    emitUserTimingMeasure(activeTrace);
    logCompletion(activeTrace);
  }

  traceRing = [activeTrace, ...traceRing].slice(0, MAX_TRACES);
  persistTraces();
  resetActive();
  notify();
}

function pathAtStart(): string {
  if (typeof window === "undefined") return "";

  return window.location.pathname;
}

export function subscribePerfTraces(listener: Listener): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

export function getPerfSnapshot(): { active: PerfTrace | null; traces: PerfTrace[] } {
  return snapshot;
}

export function initPerfTraceStore(): void {
  loadTracesFromStorage();
  persistTraces();
  notify();
}

export function clearPerfHistory() {
  traceRing = [];
  try {
    sessionStorage.removeItem(TRACES_STORAGE_KEY);
  } catch {
    // A browser can disable storage.
  }
  notify();
}

export function getActiveJourneyId(): PerfJourneyId | null {
  return activeTrace?.journey ?? null;
}

export function clearPerfTraces(): void {
  resetActive();
  traceRing = [];
  persistTraces();
  notify();
}

/** Drop an interrupted session's unfinished measurement without logging it. */
export function discardActivePerfTrace(): void {
  if (!activeTrace) return;
  resetActive();
  notify();
}

export function startJourney(
  journey: PerfJourneyId,
  trigger: string,
  options?: { startedAt?: number; destination?: string }
): void {
  if (!isPerfCollecting()) return;

  if (activeTrace) {
    finalizeActive("abandoned");
  }

  const startedAt = options?.startedAt ?? now();

  destination = options?.destination?.split(/[?#]/, 1)[0];
  shareGeneration = isPerfReportingAllowed() ? getPerfGeneration() : undefined;

  activeTrace = {
    id: traceId(),
    journey,
    trigger,
    startedAt,
    pathAtStart: pathAtStart(),
    marks: [],
    serverPhases: [],
    durations: [],
    headlineMs: null,
    headlinePhase: null,
    status: "active",
    completedAt: null,
  };

  watchVisibility();
  if (typeof document !== "undefined" && document.visibilityState === "hidden") {
    activeTrace.tainted = true;
  }

  emitUserTimingMark(journey, "start");
  notify();
}

function resolveMarkTarget(): PerfTrace | null {
  if (activeTrace) return activeTrace;
  const latest = traceRing[0];

  return latest?.status === "complete" ? latest : null;
}

export function mark(name: string, detail?: Record<string, unknown>): void {
  if (!isPerfCollecting()) return;

  const target = resolveMarkTarget();

  if (!target) return;

  const t = now() - target.startedAt;

  target.marks.push({ name, t, detail });
  emitUserTimingMark(target.journey, name);
  notify();
}

/** Record a mark at an absolute performance.now() offset from navigation start. */
export function markAt(name: string, absoluteMs: number, detail?: Record<string, unknown>): void {
  if (!isPerfCollecting()) return;

  const target = resolveMarkTarget();

  if (!target) return;

  const t = absoluteMs - target.startedAt;

  target.marks.push({ name, t, detail });
  emitUserTimingMark(target.journey, name);
  notify();
}

/** A late effect or stale router response must not finish a different trip. */
export function isPerfDestination(trace: PerfTrace, pathname: string): boolean {
  if (trace !== activeTrace || (destination && destination !== pathname)) return false;
  if (trace.journey === "load") return trace.pathAtStart === pathname;
  if (NAVIGATION_JOURNEYS.includes(trace.journey)) {
    if (trace.pathAtStart === pathname) return false;
    const route = perfRouteTemplate(pathname);

    if (trace.journey === "to-arcadia") return route === "/arcadia/[id]";
    if (trace.journey === "to-chat") return route === "/chat/[id]";

    return route === "/chat/[id]" || route === "/arcadia/[id]";
  }

  return true;
}

// Two animation frames can run while the browser is still holding the first
// presentation. Wait only for the measurement, never for rendering or input.
function deferUntilPaint(trace: PerfTrace, finish: () => void): boolean {
  if (pendingPaint) return true;
  if (trace.marks.some((m) => m.name === PERF_PHASES.navFcp)) return false;

  try {
    const paint = performance.getEntriesByName("first-contentful-paint", "paint")[0];

    if (paint) {
      markAt(PERF_PHASES.navFcp, paint.startTime);

      return false;
    }
    if (
      typeof PerformanceObserver === "undefined" ||
      !PerformanceObserver.supportedEntryTypes?.includes("paint")
    )
      return false;

    pendingPaint = new PerformanceObserver((list, observer) => {
      if (observer !== pendingPaint || activeTrace !== trace) return;
      const entry = list.getEntriesByName("first-contentful-paint", "paint")[0];

      if (!entry) return;
      if (!isPerfCollecting() || !isPerfDestination(trace, pathAtStart())) {
        discardActivePerfTrace();

        return;
      }
      markAt(PERF_PHASES.navFcp, entry.startTime);
      finish();
    });
    pendingPaint.observe({ type: "paint", buffered: true });

    return true;
  } catch {
    // Some browsers expose the API but reject buffered paint observation.
    pendingPaint?.disconnect();
    pendingPaint = undefined;

    return false;
  }
}

export function completeForJourney(
  expected: PerfJourneyId | PerfJourneyId[],
  name: string,
  detail?: Record<string, unknown>
): void {
  if (!isPerfCollecting() || !activeTrace) return;

  const allowed = Array.isArray(expected) ? expected : [expected];

  if (!allowed.includes(activeTrace.journey)) return;
  const path = pathAtStart();

  if (!isPerfDestination(activeTrace, path)) return;
  if (name === PERF_PHASES.homeComposerReady && path !== "/") return;
  if (name === PERF_PHASES.chatUsable && path === "/") return;

  const trace = activeTrace;
  const readyAt = now();

  const finish = () => {
    if (activeTrace === trace) complete(name, detail, readyAt);
  };

  if (trace.journey === "load" && deferUntilPaint(trace, finish)) return;
  finish();
}

export function complete(name: string, detail?: Record<string, unknown>, readyAt = now()): void {
  if (!isPerfCollecting() || !activeTrace) return;

  // Observer delivery may be delayed. Charge only the later prerequisite.
  const paint =
    activeTrace.journey === "load"
      ? activeTrace.marks.find((m) => m.name === PERF_PHASES.navFcp)
      : undefined;
  const t = Math.max(readyAt - activeTrace.startedAt, paint?.t ?? 0);
  const visible = activeTrace.marks.find((m) => m.name === PERF_PHASES.chatVisible);

  if (visible && paint) visible.t = Math.max(visible.t, paint.t);

  activeTrace.marks.push({ name, t, detail });
  activeTrace.headlineMs = t;
  activeTrace.headlinePhase = name;
  activeTrace.status = "complete";
  activeTrace.completedAt = activeTrace.startedAt + t;
  if (activeTrace.journey !== "load" && t > STALE_JOURNEY_MS) activeTrace.tainted = true;
  activeTrace.durations = collectJourneyDurations({
    journey: activeTrace.journey,
    startedAt: activeTrace.startedAt,
    headlineMs: t,
    marks: activeTrace.marks,
  });

  if (visible && name === PERF_PHASES.chatUsable) {
    activeTrace.durations.push({ name: PERF_DURATIONS.chatWait, ms: Math.max(0, t - visible.t) });
  }

  emitUserTimingMark(activeTrace.journey, name);
  emitUserTimingMeasure(activeTrace);
  logCompletion(activeTrace);
  // Snapshot at completion: marks that arrive late must not change what is reported.
  if (shareGeneration === getPerfGeneration()) reportPerfTrace(activeTrace);

  traceRing = [activeTrace, ...traceRing.filter((tr) => tr.id !== activeTrace!.id)].slice(
    0,
    MAX_TRACES
  );
  persistTraces();
  resetActive();
  notify();
}

export function addServerPhases(phases: Array<{ name: string; ms: number }>): void {
  if (!isPerfCollecting() || phases.length === 0) return;

  const target = activeTrace ?? traceRing[0];

  if (!target) return;

  for (const phase of phases) {
    const existing = target.serverPhases.find((p) => p.name === phase.name);

    if (existing) {
      existing.ms = phase.ms;
    } else {
      target.serverPhases.push({ name: phase.name, ms: phase.ms, source: "server" });
    }
  }

  persistTraces();
  notify();
}
