import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import "../helpers/render";

import { setPerfConsentOn, setPerfSessionAllowed } from "@/lib/perf/enabled";
import { PERF_MAX_MS, PerfBatchSchema, PerfEventSchema } from "@/lib/perf/events";
import { PERF_DURATIONS } from "@/lib/perf/journeys";
import {
  clearPerfReportQueue,
  flushPerfReports,
  reportPerfTrace,
  reportSpeakBackgroundTiming,
} from "@/lib/perf/report";
import type { PerfTrace } from "@/lib/perf/trace-store";

const THREAD_ID = "3f2b8c1e-9d4a-4e7b-8a61-0c5d2e9f7a13";
const PATH = `/chat/${THREAD_ID}`;

function navigationTrace(overrides: Partial<PerfTrace> = {}): PerfTrace {
  return {
    id: "1-abc",
    journey: "to-chat",
    trigger: `link:${PATH}`,
    startedAt: 100,
    pathAtStart: PATH,
    marks: [
      { name: "nav:push", t: 12.4 },
      { name: "chat:ready", t: 184.6 },
    ],
    serverPhases: [],
    headlineMs: 184.6,
    headlinePhase: "chat:ready",
    status: "complete",
    completedAt: 285,
    ...overrides,
  };
}

async function beaconBodies(
  sendBeacon: ReturnType<typeof mock<(url: string, body: Blob) => boolean>>
): Promise<Array<{ url: string; body: unknown }>> {
  const out: Array<{ url: string; body: unknown }> = [];

  for (const [url, blob] of sendBeacon.mock.calls) {
    out.push({ url, body: JSON.parse(await blob.text()) });
  }

  return out;
}

describe("reportSpeakBackgroundTiming", () => {
  const sendBeacon = mock((_url: string, _body: Blob) => true);
  const originalSendBeacon = Object.getOwnPropertyDescriptor(navigator, "sendBeacon");
  const originalPath = `${window.location.pathname}${window.location.search}${window.location.hash}`;

  beforeEach(() => {
    sendBeacon.mockClear();
    Object.defineProperty(navigator, "sendBeacon", { value: sendBeacon, configurable: true });
    window.history.replaceState(null, "", PATH);
    setPerfSessionAllowed(true);
    setPerfConsentOn(true);
    clearPerfReportQueue();
  });

  afterEach(() => {
    setPerfConsentOn(false);
    setPerfSessionAllowed(false);
    clearPerfReportQueue();
    window.history.replaceState(null, "", originalPath);
    if (originalSendBeacon) {
      Object.defineProperty(navigator, "sendBeacon", originalSendBeacon);
    } else {
      Reflect.deleteProperty(navigator, "sendBeacon");
    }
  });

  test("without consent nothing is queued or sent", () => {
    setPerfConsentOn(false);
    reportSpeakBackgroundTiming(PERF_DURATIONS.speakSetup, 42.7);
    flushPerfReports();
    expect(sendBeacon).not.toHaveBeenCalled();
  });

  test("turning consent off before the flush drops what was waiting", () => {
    reportSpeakBackgroundTiming(PERF_DURATIONS.speakSetup, 42.7);
    setPerfConsentOn(false);
    flushPerfReports();
    expect(sendBeacon).not.toHaveBeenCalled();
  });

  test("a signed-out session reports nothing even with a stale consent flag", () => {
    setPerfSessionAllowed(false);
    reportSpeakBackgroundTiming(PERF_DURATIONS.speakSetup, 42.7);
    flushPerfReports();
    expect(sendBeacon).not.toHaveBeenCalled();
  });

  test("with consent, one beacon carries a clamped, id-free speak-background phase", async () => {
    reportSpeakBackgroundTiming(PERF_DURATIONS.speakSetup, 61.8);
    reportSpeakBackgroundTiming(PERF_DURATIONS.speakSetup, 9_999_999);
    flushPerfReports();

    expect(sendBeacon).toHaveBeenCalledTimes(1);

    const [{ url, body }] = await beaconBodies(sendBeacon);
    const parsed = PerfBatchSchema.safeParse(body);

    expect(url).toBe("/api/perf/ingest");
    expect(parsed.success).toBe(true);
    expect(parsed.success && parsed.data.events).toEqual([
      expect.objectContaining({
        kind: "phase",
        journey: "speak-background",
        phase: PERF_DURATIONS.speakSetup,
        route: "/chat/[id]",
        trigger: "other",
        ms: 62,
      }),
      expect.objectContaining({
        kind: "phase",
        journey: "speak-background",
        phase: PERF_DURATIONS.speakSetup,
        ms: PERF_MAX_MS,
      }),
    ]);

    const text = JSON.stringify(body);

    expect(text).not.toContain(THREAD_ID);
    expect(text).not.toContain(PATH);
    expect(text).not.toContain("detail");
    expect(Object.keys((body as { events: object[] }).events[0]).sort()).toEqual([
      "build",
      "conn",
      "device",
      "journey",
      "kind",
      "ms",
      "phase",
      "route",
      "trigger",
    ]);
  });

  test("the server rejects mixed journey and step names and arbitrary tool names", () => {
    const event = {
      kind: "phase",
      journey: "speak-background",
      phase: "speak:tool:read_stage",
      route: "/speak",
      trigger: "other",
      device: "desktop",
      conn: "4g",
      build: "0.29.0",
      ms: 25,
    };
    expect(PerfEventSchema.safeParse(event).success).toBe(true);
    for (const patch of [
      { journey: "load" },
      { phase: "nav:push" },
      { kind: "journey" },
      { phase: "speak:tool:secret" },
      { text: "sample" },
    ])
      expect(PerfEventSchema.safeParse({ ...event, ...patch }).success).toBe(false);
  });

  test("flush keeps speak-background events in a separate batch from navigation journeys", async () => {
    reportPerfTrace(navigationTrace());
    reportSpeakBackgroundTiming(PERF_DURATIONS.speakSetup, 55);
    flushPerfReports();

    expect(sendBeacon).toHaveBeenCalledTimes(2);

    const bodies = await beaconBodies(sendBeacon);
    const journeys = bodies.map(({ body }) => {
      const events = (body as { events: Array<{ journey: string }> }).events;

      expect(PerfBatchSchema.safeParse(body).success).toBe(true);
      expect(new Set(events.map((e) => e.journey)).size).toBe(1);

      return events[0].journey;
    });

    expect(journeys).toEqual(["to-chat", "speak-background"]);
    expect(JSON.stringify(bodies)).not.toContain(THREAD_ID);
  });
});
