import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup } from "@testing-library/react";
import { useRef } from "react";

import { render } from "../helpers/render";

import { usePerfChatReady } from "@/hooks/use-perf-chat-ready";
import {
  getPerfConsentState,
  loadPerfConsent,
  primePerfConsent,
  resetPerfConsent,
  setPerfConsent,
} from "@/lib/perf/consent";
import {
  isLayoutReportingAllowed,
  isPerfReportingAllowed,
  setPerfConsentOn,
  setPerfSessionAllowed,
} from "@/lib/perf/enabled";
import { PERF_REPORTABLE_PHASES, PerfBatchSchema, type PerfEvent } from "@/lib/perf/events";
import { measureEarlierMessages } from "@/lib/perf/history";
import { journeySegments } from "@/lib/perf/measure";
import { clearPerfReportQueue, flushPerfReports, reportPerfTrace } from "@/lib/perf/report";
import {
  clearPerfTraces,
  completeForJourney,
  getPerfSnapshot,
  startJourney,
} from "@/lib/perf/trace-store";
import { documentReporter } from "@/lib/perf/vitals";
import { isVoiceTraceAllowed } from "@/lib/perf/voice-trace";

const frames = new Map<number, FrameRequestCallback>();
let frameId = 0;
const beacon = mock((_url: string, _body: Blob) => true);
const raf = globalThis.requestAnimationFrame;
const cancel = globalThis.cancelAnimationFrame;
let originalBeacon: PropertyDescriptor | undefined;
const path = "/sandbox/arcadia/private-message-id";
function frame() {
  act(() => {
    const pending = [...frames.values()];
    frames.clear();
    for (const callback of pending) callback(performance.now());
  });
}
function Chat({ checking, empty = false }: { checking: boolean; empty?: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLDivElement>(null);

  usePerfChatReady({
    threadId: "private-message-id",
    stage,
    composer,
    checkingStream: checking,
    hidden: false,
    emptyPicker: empty,
  });
  return (
    <>
      <div ref={stage}>
        <div className="conversation-scroll" />
      </div>
      <div ref={composer}>
        <div className="editor-surface" contentEditable />
      </div>
    </>
  );
}
function chat(checking: boolean, empty = false) {
  const view = render(<Chat checking={checking} empty={empty} />);
  const scroller = view.container.querySelector<HTMLElement>(".conversation-scroll")!;
  Object.defineProperty(scroller, "clientHeight", { value: 200 });
  Object.defineProperty(scroller, "scrollHeight", { value: 300 });
  scroller.scrollTop = 100;
  Object.defineProperty(view.container.querySelector(".editor-surface")!, "getClientRects", {
    value: () => [{}],
  });
  return { view, scroller };
}
async function readSent() {
  flushPerfReports();
  const events: PerfEvent[] = [];
  for (const [url, body] of beacon.mock.calls) {
    expect(url).toBe("/api/perf/ingest");
    const text = await body.text();
    expect(text).not.toContain("private-message-id");
    expect(text).not.toContain("secret-user");
    events.push(...PerfBatchSchema.parse(JSON.parse(text)).events);
  }
  return events;
}
beforeEach(() => {
  window.history.replaceState(null, "", path);
  sessionStorage.clear();
  clearPerfTraces();
  resetPerfConsent();
  setPerfSessionAllowed(true);
  setPerfConsentOn(true);
  originalBeacon = Object.getOwnPropertyDescriptor(navigator, "sendBeacon");
  Object.defineProperty(navigator, "sendBeacon", { value: beacon, configurable: true });
  beacon.mockClear();
  globalThis.requestAnimationFrame = (fn) => {
    frames.set(++frameId, fn);
    return frameId;
  };
  globalThis.cancelAnimationFrame = (id) => {
    frames.delete(id);
  };
});
afterEach(() => {
  cleanup();
  frames.clear();
  globalThis.requestAnimationFrame = raf;
  globalThis.cancelAnimationFrame = cancel;
  if (originalBeacon) Object.defineProperty(navigator, "sendBeacon", originalBeacon);
  else Reflect.deleteProperty(navigator, "sendBeacon");
  setPerfSessionAllowed(false);
  clearPerfTraces();
  clearPerfReportQueue();
  resetPerfConsent();
  window.history.replaceState(null, "", "/");
});

describe("First contentful paint on a fresh document", () => {
  const originalObserver = globalThis.PerformanceObserver;
  const disconnect = mock(() => {});
  const observe = mock((_options: PerformanceObserverInit) => {});
  let deliver: (name: string, startTime: number) => void;

  beforeEach(() => {
    disconnect.mockReset();
    observe.mockReset();
    globalThis.PerformanceObserver = class {
      static supportedEntryTypes = ["paint"];
      disconnect = disconnect;
      observe = observe;
      constructor(callback: PerformanceObserverCallback) {
        deliver = (name, startTime) =>
          callback(
            {
              getEntriesByName: (wanted: string, type: string) =>
                wanted === name && type === "paint" ? [{ startTime }] : [],
            } as unknown as PerformanceObserverEntryList,
            this as unknown as PerformanceObserver
          );
      }
    } as unknown as typeof PerformanceObserver;
  });

  afterEach(() => {
    globalThis.PerformanceObserver = originalObserver;
  });

  test("readiness and visibility wait for content and use paint time, not notification time", async () => {
    // This document has its own time origin, independent of the suite's runtime.
    const clock = spyOn(performance, "now").mockReturnValue(180);
    const paint = 230;
    try {
      startJourney("load", "document:" + path, { startedAt: 0 });
      const trace = getPerfSnapshot().active!;
      chat(false);
      frame();
      frame();
      clock.mockReturnValue(290);
      expect(observe).toHaveBeenCalledWith({ type: "paint", buffered: true });
      deliver("first-paint", paint - 1);
      expect(getPerfSnapshot().active).toBe(trace);
      expect(await readSent()).toHaveLength(0);
      deliver("first-contentful-paint", paint);
      expect(disconnect).toHaveBeenCalledTimes(1);
      deliver("first-contentful-paint", paint + 1);
      expect(trace.completedAt).toBe(paint);
      const events = await readSent();
      expect(events.filter((e) => e.kind === "journey")).toHaveLength(1);
      for (const phase of ["chat:usable", "chat:visible", "nav:fcp"]) {
        expect(events.find((e) => e.phase === phase)).toMatchObject({ ms: paint });
      }
      expect(events.find((e) => e.phase === "chat:wait-after-view")).toMatchObject({ ms: 0 });
    } finally {
      clock.mockRestore();
    }
  });

  test("a late paint callback cannot charge its delivery delay to the home composer", () => {
    window.history.replaceState(null, "", "/");
    const clock = spyOn(performance, "now").mockReturnValue(180);
    try {
      startJourney("load", "document:/", { startedAt: 0 });
      completeForJourney("load", "home:composer-ready");
      clock.mockReturnValue(290);
      completeForJourney("load", "home:composer-ready");
      deliver("first-contentful-paint", 115);
      expect(observe).toHaveBeenCalledTimes(1);
      expect(getPerfSnapshot().traces[0]?.headlineMs).toBe(180);
    } finally {
      clock.mockRestore();
    }
  });

  test("a paint received between auth and readiness needs no new observer", () => {
    const entries = spyOn(performance, "getEntriesByName").mockReturnValue([
      { startTime: 18 } as PerformanceEntry,
    ]);
    try {
      startJourney("load", "document:" + path, { startedAt: 0 });
      completeForJourney("load", "chat:usable");
      expect(observe).not.toHaveBeenCalled();
      expect(getPerfSnapshot().traces[0]?.marks).toContainEqual({
        name: "nav:fcp",
        t: 18,
        detail: undefined,
      });
    } finally {
      entries.mockRestore();
    }
  });

  test("a superseded or discarded load cannot report from a queued callback", async () => {
    startJourney("load", "document:" + path, { startedAt: 0 });
    completeForJourney("load", "chat:usable");
    startJourney("thread-switch", "sidebar");
    const next = getPerfSnapshot().active;
    deliver("first-contentful-paint", 85);
    expect(getPerfSnapshot().active).toBe(next);
    expect(next?.marks).toEqual([]);
    startJourney("load", "document:" + path, { startedAt: 0 });
    completeForJourney("load", "chat:usable");
    clearPerfTraces();
    deliver("first-contentful-paint", 103);
    expect(disconnect).toHaveBeenCalledTimes(2);
    expect(await readSent()).toHaveLength(0);
  });

  test("unsupported buffered paints fall back to the verified readiness time", () => {
    observe.mockImplementationOnce(() => {
      throw Error("unsupported");
    });
    startJourney("load", "document:" + path, { startedAt: 0 });
    completeForJourney("load", "chat:usable");
    expect(disconnect).toHaveBeenCalledTimes(1);
    expect(getPerfSnapshot().traces[0]?.headlinePhase).toBe("chat:usable");
  });
});

describe("Real conversation measurements", () => {
  test("a late auth decision can start the initial load after the chat mounted", async () => {
    chat(false);
    startJourney("load", "document:" + path, { startedAt: 0 });
    frame();
    frame();
    const events = await readSent();
    expect(events.filter((e) => e.kind === "journey").map((e) => e.phase)).toEqual(["chat:usable"]);
  });

  test("the painted screen and editable input do not finish a locked conversation", async () => {
    startJourney("load", "document:" + path);
    const { view, scroller } = chat(true);
    frame();
    frame();
    const trace = getPerfSnapshot().active!;
    expect(trace.marks.map((m) => m.name)).toEqual(["chat:mounted", "chat:visible", "chat:editor"]);
    expect(beacon).not.toHaveBeenCalled();
    scroller.scrollTop = 30;
    view.rerender(<Chat checking={false} />);
    // Already painted. The unlock is the last condition, without a second paint delay.
    expect(getPerfSnapshot().active).toBeNull();
    expect(trace.headlinePhase).toBe("chat:usable");
    expect(trace.durations?.some((d) => d.name === "chat:wait-after-view")).toBe(true);
    const controller = new AbortController();
    const finish = measureEarlierMessages(scroller, controller.signal)!;
    finish(performance.now());
    measureEarlierMessages(scroller, controller.signal)!(null);
    const events = await readSent();
    expect(events.filter((e) => e.kind === "journey")).toHaveLength(1);
    expect(events.map((e) => e.phase)).toEqual(
      expect.arrayContaining([
        "chat:unlocked",
        "history:fetch",
        "history:render",
        "history:ready",
        "history:error",
      ])
    );
    expect(events.every((e) => e.route === "/arcadia/[id]")).toBe(true);
  });
  test("an unlock between frames preserves the paint already scheduled", () => {
    startJourney("load", "document:" + path);
    const { view } = chat(true);
    frame();
    view.rerender(<Chat checking={false} />);
    expect(getPerfSnapshot().active).not.toBeNull();
    frame();
    expect(getPerfSnapshot().active).toBeNull();
  });

  test("empty chats wait for the style picker, and visible content must be positioned", async () => {
    startJourney("load", "document:" + path);
    const { scroller } = chat(false, true);
    scroller.scrollTop = 0;
    frame();
    frame();
    expect(getPerfSnapshot().active).toBeTruthy();
    scroller.innerHTML = '<div role="radiogroup" aria-label="Chat style"></div>';
    scroller.dispatchEvent(new Event("scroll"));
    frame();
    frame();
    expect(getPerfSnapshot().active).toBeTruthy();
    scroller.scrollTop = 100;
    scroller.dispatchEvent(new Event("scroll"));
    frame();
    frame();
    expect((await readSent()).filter((x) => x.kind === "journey").map((x) => x.phase)).toEqual([
      "chat:usable",
    ]);
  });
  test("a slow page cannot finish a later navigation or a different route", async () => {
    startJourney("load", "document:" + path);
    chat(false);
    frame();
    startJourney("thread-switch", "sidebar-thread", { destination: "/chat/another" });
    frame();
    window.history.replaceState(null, "", "/chat/intermediate");
    completeForJourney("thread-switch", "chat:usable");
    expect(getPerfSnapshot().active?.journey).toBe("thread-switch");
    expect(await readSent()).toEqual([]);
    window.history.replaceState(null, "", "/chat/another");
    completeForJourney("thread-switch", "chat:usable");
    expect((await readSent())[0]).toMatchObject({ journey: "thread-switch", route: "/chat/[id]" });
  });
  test("ignores a different route's later prefetch in the same window", () => {
    const segments = journeySegments(
      {
        journey: "thread-switch",
        startedAt: 0,
        headlineMs: 200,
        marks: [],
        destinationPath: "/chat/target",
      },
      [
        { name: "/chat/target?_rsc=a", startTime: 10, responseStart: 50, responseEnd: 60 },
        { name: "/chat/other?_rsc=b", startTime: 80, responseStart: 190, responseEnd: 195 },
      ],
      window.location.origin
    );
    expect(segments.find((d) => d.name === "seg:server")?.ms).toBe(40);
  });
  test("navigation phases span batches exactly once and exclude voice spans", async () => {
    startJourney("load", "document:" + path);
    const trace = getPerfSnapshot().active!;
    reportPerfTrace({
      ...trace,
      status: "complete",
      headlinePhase: "chat:usable",
      headlineMs: 280,
      marks: PERF_REPORTABLE_PHASES.map((name, t) => ({ name, t })),
    });
    const events = await readSent();
    expect(beacon).toHaveBeenCalledTimes(2);
    expect(events.slice(1).map((e) => e.phase)).toEqual(
      PERF_REPORTABLE_PHASES.filter((phase) => !phase.startsWith("speak:"))
    );
  });
  test("late document vitals are deduplicated, templated and never carry the entry", async () => {
    const report = documentReporter("/arcadia/[id]");
    window.history.replaceState(null, "", "/settings");
    const entry = { name: "LCP", value: 345.3, entries: [{ url: path }], id: "secret-user" };
    report(entry);
    report(entry);
    report({ name: "FCP", value: 40, navigationType: "soft-navigation" });
    report({ name: "__proto__", value: 99 });
    report({ name: "TTFB", value: Number.NaN });
    report({ name: "INP", value: 95 });
    expect((await readSent()).map((e) => [e.route, e.phase, "ms" in e ? e.ms : e.cls])).toEqual([
      ["/arcadia/[id]", "vital:lcp", 345],
      ["/arcadia/[id]", "vital:inp", 95],
    ]);
  });
  test("a cached hint allows neither voice capture nor CLS until the server responds", async () => {
    const user = "test-perf-consent";
    const hint = "ol:perf-consent:" + user;
    const fetch = spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(Response.json({ state: "on", layout: false }))
      .mockResolvedValueOnce(Response.json({ state: "on", layout: true }));

    try {
      localStorage.setItem(hint, "on");
      primePerfConsent(user);
      expect(isPerfReportingAllowed()).toBe(true);
      expect(isVoiceTraceAllowed()).toBe(false);
      expect(isLayoutReportingAllowed()).toBe(false);

      await loadPerfConsent(user);
      expect(isVoiceTraceAllowed()).toBe(true);
      expect(isLayoutReportingAllowed()).toBe(false);

      await loadPerfConsent(user);
      expect(isVoiceTraceAllowed()).toBe(true);
      expect(isLayoutReportingAllowed()).toBe(true);

      resetPerfConsent();
      expect(isVoiceTraceAllowed()).toBe(false);
      expect(isLayoutReportingAllowed()).toBe(false);
    } finally {
      fetch.mockRestore();
      localStorage.removeItem(hint);
    }
  });
  test("CLS requires a confirmed layout capability and preserves decimal scores only", async () => {
    const before = documentReporter("/chat/[id]");
    before({ name: "CLS", value: 0.125 });
    expect(await readSent()).toEqual([]);
    const fetch = spyOn(globalThis, "fetch").mockResolvedValue(
      Response.json({ state: "on", layout: true })
    );
    try {
      await loadPerfConsent("secret-user");
      const report = documentReporter("/chat/[id]");
      const metric = {
        name: "CLS",
        value: 0.04212346,
        entries: [{ target: "private-message-id" }],
      };
      report(metric);
      report(metric);
      expect(await readSent()).toEqual([
        expect.objectContaining({ phase: "vital:cls", cls: 0.042123 }),
      ]);
      const events = await readSent();
      expect(events[0]).not.toHaveProperty("ms");
      expect(events[0]).not.toHaveProperty("entries");
    } finally {
      fetch.mockRestore();
    }
  });

  test("sign-out and opt-out invalidate pending work even after re-enabling", async () => {
    const report = documentReporter("/chat/[id]");
    startJourney("load", "document:" + path);
    setPerfConsentOn(false);
    setPerfConsentOn(true);
    report({ name: "INP", value: 120 });
    completeForJourney("load", "chat:usable");
    const fresh = documentReporter("/");
    setPerfSessionAllowed(false);
    setPerfSessionAllowed(true);
    fresh({ name: "LCP", value: 90 });
    expect(await readSent()).toEqual([]);
  });
  test("an immediate opt-out is written after the in-flight first-visit opt-in", async () => {
    const puts: boolean[] = [];
    let resolve!: (r: Response) => void;
    const pending = new Promise<Response>((r) => {
      resolve = r;
    });
    const fetch = spyOn(globalThis, "fetch").mockImplementation(((
      _url: unknown,
      init?: RequestInit
    ) => {
      if (init?.method !== "PUT") return Promise.resolve(Response.json({ state: "unset" }));
      const { enabled } = JSON.parse(String(init.body));
      puts.push(enabled);
      return enabled ? pending : Promise.resolve(Response.json({ state: "off" }));
    }) as typeof globalThis.fetch);
    try {
      await loadPerfConsent("test-user");
      const enable = setPerfConsent(true, "notice");
      const disable = setPerfConsent(false);
      expect(isPerfReportingAllowed()).toBe(false);
      expect(puts).toEqual([true]);
      resolve(Response.json({ state: "on" }));
      expect(await enable).toBe(false);
      expect(await disable).toBe(true);
      expect(puts).toEqual([true, false]);
      expect(getPerfConsentState()).toBe("off");
      expect(isPerfReportingAllowed()).toBe(false);
    } finally {
      resolve(Response.json({ state: "on" }));
      fetch.mockRestore();
    }
  });
  test("a scheduled first-visit callback loses permission when someone turns sharing off", async () => {
    const fetch = spyOn(globalThis, "fetch").mockResolvedValue(Response.json({ state: "off" }));
    try {
      await setPerfConsent(false);
      expect(await setPerfConsent(true, "notice")).toBe(false);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(isPerfReportingAllowed()).toBe(false);
    } finally {
      fetch.mockRestore();
    }
  });
  test("a stale read cannot re-enable an opted-out account", async () => {
    let resolve!: (r: Response) => void;
    const pending = new Promise<Response>((r) => {
      resolve = r;
    });
    const fetch = spyOn(globalThis, "fetch").mockImplementation(((
      _url: unknown,
      init?: RequestInit
    ) =>
      init?.method === "PUT"
        ? Promise.resolve(Response.json({ state: "off" }))
        : pending) as typeof globalThis.fetch);
    try {
      const read = loadPerfConsent("test-user");
      expect(await setPerfConsent(false)).toBe(true);
      resolve(Response.json({ state: "on" }));
      await read;
      expect(getPerfConsentState()).toBe("off");
      expect(isPerfReportingAllowed()).toBe(false);
    } finally {
      fetch.mockRestore();
    }
  });
});
