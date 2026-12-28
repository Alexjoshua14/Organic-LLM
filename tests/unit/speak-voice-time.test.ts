import { afterEach, beforeEach, describe, expect, jest, spyOn, test } from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";

import { useRealtimeVoice } from "@/hooks/use-realtime-voice";
import { isAmbientClientEvent } from "@/lib/speak/ambient-item";
import { SPEAK_IDLE_PAUSE_MS } from "@/lib/speak/voice-idle";
import { createVoiceTime } from "@/lib/speak/voice-time";
import {
  createRealtimeVoiceHarness,
  speakReply,
  systemItemTexts,
  type RealtimeVoiceHarness,
  type SpeakRouteHandler,
} from "../helpers/mock-realtime-voice";
import { ensureDom } from "../helpers/render";

ensureDom();

let harness: RealtimeVoiceHarness;
let restoreFetch: () => void;
let now: number;
let clock: ReturnType<typeof spyOn<typeof Date, "now">>;

beforeEach(() => {
  jest.useFakeTimers();
  now = new Date(2026, 11, 12, 23, 59, 0).getTime();
  clock = spyOn(Date, "now").mockImplementation(() => now);
  harness = createRealtimeVoiceHarness();
  restoreFetch = harness.install();
});

afterEach(() => {
  cleanup();
  restoreFetch();
  clock.mockRestore();
  jest.useRealTimers();
});

function voice(session?: SpeakRouteHandler) {
  if (session) {
    restoreFetch();
    harness = createRealtimeVoiceHarness({ session });
    restoreFetch = harness.install();
  }

  return renderHook(() => useRealtimeVoice({ transportFactory: harness.transportFactory })).result;
}

function emit(type = "session.created") {
  act(() => harness.transport.emit({ type }));
}

describe("Realtime time cues", () => {
  test("one silent local clock on open, then only on an interaction in a new minute", async () => {
    const result = voice();

    await act(() => result.current.connect());
    expect(harness.transport.sent).toHaveLength(0);
    emit();
    const [first] = systemItemTexts(harness.transport);

    expect(first).toContain("[Time] Local 2026-12-12 23:59, call +0s. Started.");
    expect(first).toContain("Silent context");
    expect(first!.length).toBeLessThan(120);
    expect(first).not.toContain("thread-1");
    expect(isAmbientClientEvent(harness.transport.sent[0]?.event_id as string)).toBe(true);
    emit("input_audio_buffer.speech_started");
    emit("input_audio_buffer.speech_stopped");
    emit("response.created");
    now += 75_000;
    await act(async () => { jest.advanceTimersByTime(75_000); });
    expect(harness.transport.sent).toHaveLength(1);

    emit("response.done");
    emit("input_audio_buffer.speech_started");
    emit("input_audio_buffer.speech_started");
    expect(systemItemTexts(harness.transport)[1]).toBe("[Time] Local 2026-12-13 00:00, call +1m 15s.");
    expect(harness.transport.sent.map((e) => e.type)).toEqual([
      "conversation.item.create", "conversation.item.create",
    ]);
    expect(result.current.transcript).toEqual([]);
    expect(harness.callsTo("transcript")).toHaveLength(0);
  });

  test("a timed-out call reports the actual pause even after a failed resume", async () => {
    const result = voice((_body, n) => n === 2
      ? speakReply(503, { error: "Retry later" })
      : { sessionId: `s${n}`, clientSecret: "secret", threadId: "same", resumed: n > 1 });

    await act(() => result.current.connect());
    emit();
    now += SPEAK_IDLE_PAUSE_MS;
    await act(async () => { jest.advanceTimersByTime(SPEAK_IDLE_PAUSE_MS); });
    expect(result.current.paused).toBe(true);
    now += 32_000;
    await act(() => result.current.resume());
    expect(result.current.connected).toBe(false);
    now += 45_000;
    await act(() => result.current.resume());
    emit();

    expect(systemItemTexts(harness.transport)[0]).toContain("Resumed 1m 17s after idle pause");
    expect(harness.transport.sent).toHaveLength(1);
  });

  test("an explicit End followed by a typed turn gives context before the request", async () => {
    const result = voice();

    await act(() => result.current.connect());
    await act(() => result.current.disconnect());
    now += 9_000;
    await act(() => result.current.connect());
    act(() => { result.current.sendTextEvent("How long was I gone?"); });

    expect(systemItemTexts(harness.transport)[0]).toContain("Resumed 9s after stop");
    expect(harness.transport.sent.map((e) => e.type)).toEqual([
      "conversation.item.create", "conversation.item.create", "response.create",
    ]);
    expect(harness.transport.sent[0]?.item).toMatchObject({ role: "system" });
    expect(harness.transport.sent[1]?.item).toMatchObject({ role: "user" });
  });

  test("a new thread, a reset or a stale transport cannot inherit a stop", async () => {
    const result = voice((_body, n) => ({
      sessionId: `s${n}`, clientSecret: "secret", threadId: n === 1 ? "first" : "second",
    }));

    await act(() => result.current.connect());
    const old = harness.transport;

    await act(() => result.current.disconnect());
    now += 90_000;
    await act(() => result.current.startNew());
    act(() => old.emit({ type: "session.created" }));
    expect(harness.transport.sent).toHaveLength(0);
    emit();
    expect(systemItemTexts(harness.transport)[0]).toContain("Started.");

    await act(() => result.current.resetSession());
    now += 30_000;
    await act(() => result.current.connect());
    emit();
    expect(systemItemTexts(harness.transport)[0]).toContain("Started.");
  });

  test("Jev measures a stop with no thread id and keeps the marker scoped to its surface", async () => {
    const result = voice((_body, n) => ({
      sessionId: `s${n}`, clientSecret: "secret", threadId: null, stage: true,
      stageTimeKey: n === 3 ? "another-stage" : "owner-jev",
      lastTurnAt: now - 120_000,
    }));

    await act(() => result.current.connect({ stage: true, stageSettings: { jevStage: true } }));
    emit();
    expect(systemItemTexts(harness.transport)[0]).toContain("Last saved turn 2m 0s ago.");
    await act(() => result.current.disconnect());
    now += 15_000;
    await act(() => result.current.connect({ stage: true, stageSettings: { jevStage: true } }));
    emit();
    expect(systemItemTexts(harness.transport)[0]).toContain("Resumed 15s after stop.");
    expect(systemItemTexts(harness.transport)[0]).not.toContain("owner-jev");
    await act(() => result.current.disconnect());
    now += 43_000;
    await act(() => result.current.connect({ stage: true }));
    emit();
    expect(systemItemTexts(harness.transport)[0]).not.toContain("after stop");
  });

  test("a reload reuses the original call clock without claiming the user was away", async () => {
    const result = voice(() => ({
      sessionId: "next", clientSecret: "secret", threadId: "same",
      continued: true, startedAt: now - 101_000, lastTurnAt: now - 43_000,
    }));

    await act(() => result.current.connect({ resumeSessionId: "previous" }));
    emit();
    expect(systemItemTexts(harness.transport)[0]).toContain("call +1m 41s. Reconnected to the same call.");
    expect(systemItemTexts(harness.transport)[0]).not.toContain("43s");
  });

  test("connection loss is distinct from a manual stop", async () => {
    const result = voice();

    await act(() => result.current.connect());
    act(() => harness.transport.events!.onClosed("Network lost"));
    now += 12_000;
    await act(() => result.current.connect());
    emit();
    expect(systemItemTexts(harness.transport)[0]).toContain("Resumed 12s after connection loss.");
  });

  test("a failed silent send retries on speech without surfacing an ambient error", async () => {
    const result = voice();

    await act(() => result.current.connect());
    const transport = harness.transport;
    const send = transport.send;

    transport.send = () => false;
    emit();
    transport.send = () => { throw new Error("channel closing"); };
    emit();
    transport.send = send;
    emit("input_audio_buffer.speech_started");
    act(() => transport.emit({ type: "error", error: { event_id: transport.sent[0]!.event_id } }));
    expect(systemItemTexts(transport)).toHaveLength(1);
    expect(result.current.error).toBeNull();
  });

  test("background and mute markers suspend cues and resume once even within the minute", () => {
    const transport = harness.transportFactory();
    const time = createVoiceTime();

    time.connect({ transport, key: "x", startedAt: now, resumed: false, reconnected: false });
    time.cue();
    time.suspend("background");
    now += 60_000;
    time.suspend("background");
    now += 8_000;
    time.cue();
    expect(transport.sent).toHaveLength(1);
    time.resume();
    time.resume();
    time.cue();
    expect(systemItemTexts(transport)[1]).toContain("Mic resumed after 1m 8s (background)");
    time.suspend("mute");
    now += 7_000;
    time.resume();
    expect(systemItemTexts(transport)[2]).toContain("Mic resumed after 7s (mute)");
    time.stop("stop");
    time.resume();
    time.cue();
    expect(transport.sent).toHaveLength(3);
  });
});
