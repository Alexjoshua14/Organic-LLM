import { afterEach, describe, expect, jest, test } from "bun:test";
import { act, cleanup, fireEvent, within } from "@testing-library/react";

import { render } from "../helpers/render";

import { VoiceDashboard } from "@/app/admin/voice-performance/voice-dashboard";
import { VoiceWaterfall } from "@/app/admin/voice-performance/voice-waterfall";
import { type VoiceTimingSeries } from "@/lib/admin/voice-performance";
import { primePerfConsent, resetPerfConsent } from "@/lib/perf/consent";
import { setPerfConsentOn, setPerfSessionAllowed } from "@/lib/perf/enabled";
import { PERF_DURATIONS } from "@/lib/perf/journeys";
import { reportSpeakBackgroundTiming } from "@/lib/perf/report";
import {
  clearVoiceTrace,
  getVoiceTrace,
  MAX_VOICE_SPANS,
  startVoiceTrace,
} from "@/lib/perf/voice-trace";

afterEach(() => {
  cleanup();
  resetPerfConsent();
  clearVoiceTrace();
  setPerfConsentOn(false);
  setPerfSessionAllowed(false);
  jest.useRealTimers();
});

const fixture = (phase: VoiceTimingSeries["phase"]): VoiceTimingSeries => ({
  phase,
  p50: 420,
  p95: 750,
  samples: 47,
  points: [
    { bucket: Date.UTC(2026, 2, 3), p50: 400, p95: 700, samples: 25 },
    { bucket: Date.UTC(2026, 2, 4), p50: null, p95: null, samples: 0 },
    { bucket: Date.UTC(2026, 2, 5), p50: 450, p95: 820, samples: 22 },
  ],
});

describe("voice performance dashboard", () => {
  test("preserves gaps, scrubs the timeline and inspects a named function across ranges", () => {
    const view = render(
      <VoiceDashboard
        initialPhase={PERF_DURATIONS.speakPlayback}
        range="7d"
        series={[fixture(PERF_DURATIONS.speakPlayback), fixture("speak:tool:read_stage")]}
      />
    );
    const ui = within(view.container);
    const slider = ui.getByRole("slider", { name: /Speech end to playback/ });
    expect(slider.getAttribute("aria-valuetext")).toContain("Mar 5 UTC, 22 events");
    fireEvent.change(slider, { target: { value: "1" } });
    expect(slider.getAttribute("aria-valuetext")).toContain("Mar 4 UTC, 0 events, median —, p95 —");
    const chart = slider.closest("section")!;
    const paths = chart.querySelectorAll("svg path");
    expect(paths.length).toBe(2);
    for (const path of paths) {
      expect(path.getAttribute("d")?.match(/M/g)).toHaveLength(2);
      expect(path.getAttribute("d")).not.toContain("L");
    }
    expect(chart.querySelectorAll("tbody tr")).toHaveLength(3);

    const operation = ui.getByRole("button", { name: /read_stage/ });
    fireEvent.click(operation);
    expect(operation.getAttribute("aria-pressed")).toBe("true");
    expect(ui.getByRole("slider", { name: /read_stage/ })).toBeTruthy();
    expect(ui.getByRole("link", { name: "24 hours" }).getAttribute("href")).toContain(
      "speak%3Atool%3Aread_stage"
    );
    expect(ui.getByRole("link", { name: "7 days" }).getAttribute("aria-current")).toBe("page");
  });

  test("local timings require an explicit capture, stay bounded and clear on sign out", () => {
    setPerfSessionAllowed(true);
    setPerfConsentOn(false);
    const view = render(<VoiceWaterfall />);
    const ui = within(view.container);
    const report = () => reportSpeakBackgroundTiming(PERF_DURATIONS.speakSetup, 21);

    report();
    expect(getVoiceTrace().spans).toHaveLength(0);
    const capture = ui.getByRole("button", { name: "Capture timings" });
    expect(capture.hasAttribute("disabled")).toBe(true);
    act(() => {
      startVoiceTrace();
      report();
    });
    expect(getVoiceTrace()).toEqual({ recording: false, spans: [] });
    act(() => {
      setPerfConsentOn(true, { confirmed: false });
      startVoiceTrace();
      report();
    });
    expect(getVoiceTrace().recording).toBe(false);
    act(() => {
      setPerfConsentOn(true);
    });
    expect(capture.hasAttribute("disabled")).toBe(false);
    fireEvent.click(capture);
    expect(ui.getByRole("status").textContent).toContain("Waiting");
    act(() => {
      reportSpeakBackgroundTiming("speak:tool:secret" as never, 10);
      reportSpeakBackgroundTiming(PERF_DURATIONS.speakLearn, Number.NaN);
    });
    expect(getVoiceTrace().spans).toHaveLength(0);
    act(() => {
      for (let i = 0; i < MAX_VOICE_SPANS + 1; i++) report();
    });
    expect(ui.getAllByRole("listitem")).toHaveLength(MAX_VOICE_SPANS);
    const [span] = getVoiceTrace().spans;
    expect(Object.keys(span).sort()).toEqual(["end", "ms", "phase", "start"]);
    fireEvent.click(ui.getByRole("button", { name: "Stop capture" }));
    const stopped = getVoiceTrace();
    report();
    expect(getVoiceTrace()).toBe(stopped);
    fireEvent.click(ui.getByRole("button", { name: "Clear local timings" }));
    expect(ui.queryByRole("list")).toBeNull();
    act(() => {
      startVoiceTrace();
      report();
      setPerfConsentOn(false);
    });
    expect(getVoiceTrace()).toEqual({ recording: false, spans: [] });
    act(() => {
      setPerfConsentOn(true);
      startVoiceTrace();
      report();
      setPerfSessionAllowed(false);
    });
    expect(getVoiceTrace()).toEqual({ recording: false, spans: [] });
  });

  test("an account change clears the prior capture before the next account can share", () => {
    setPerfSessionAllowed(true);
    primePerfConsent("account-1");
    setPerfConsentOn(true);
    startVoiceTrace();
    reportSpeakBackgroundTiming(PERF_DURATIONS.speakSetup, 30);
    expect(getVoiceTrace().spans).toHaveLength(1);

    primePerfConsent("account-2");
    expect(getVoiceTrace()).toEqual({ recording: false, spans: [] });
    startVoiceTrace();
    reportSpeakBackgroundTiming(PERF_DURATIONS.speakSetup, 10);
    expect(getVoiceTrace()).toEqual({ recording: false, spans: [] });
  });

  test("a local capture ends after two minutes", () => {
    jest.useFakeTimers();
    setPerfSessionAllowed(true);
    setPerfConsentOn(true);
    startVoiceTrace();
    expect(getVoiceTrace().recording).toBe(true);
    jest.advanceTimersByTime(120_000);
    expect(getVoiceTrace().recording).toBe(false);
  });
});
