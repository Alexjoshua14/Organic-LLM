import { afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";

import { createRealtimeVoiceHarness, deferred } from "../helpers/mock-realtime-voice";
import { installVoiceBrowser } from "../helpers/voice-browser";

import { useRealtimeVoice } from "@/hooks/use-realtime-voice";
import { SPEAK_IDLE_PAUSE_MS } from "@/lib/speak/voice-idle";
import { backgroundToolMetric } from "@/lib/speak/background-metrics";
import { readMicIntent } from "@/lib/speak/mic-intent";

const startedAt = 12_345;
let browser: ReturnType<typeof installVoiceBrowser>;
let restoreFetch: () => void;

beforeEach(() => {
  jest.useFakeTimers();
  browser = installVoiceBrowser();
});

afterEach(() => {
  cleanup();
  restoreFetch();
  browser.restore();
  localStorage.removeItem("ol:speak:mic-intent");
  jest.useRealTimers();
});

async function liveCall() {
  const harness = createRealtimeVoiceHarness({
    session: () => ({ sessionId: "session", threadId: "thread", clientSecret: "test", startedAt }),
    active: () => ({ session: { sessionId: "session", startedAt } }),
  });
  restoreFetch = harness.install();
  const mic = Object.assign(new window.EventTarget(), { enabled: true, readyState: "live" });
  const filtered = { enabled: true, stop: mock(() => {}) };
  const replace = mock(async (_track: MediaStreamTrack | null) => {});
  const worklet = {
    port: {
      postMessage: mock((_data: { blocked: boolean; revision: number }) => {}),
      close: mock(() => {}),
      onmessage: null as ((event: { data: unknown }) => void) | null,
    },
    connect: mock(() => {}),
    disconnect: mock(() => {}),
  };
  const audio = {
    state: "running",
    resume: async () => {},
    close: mock(async () => {}),
    audioWorklet: { addModule: mock(async () => {}) },
    createMediaStreamDestination: () => ({ stream: { getAudioTracks: () => [filtered] } }),
    createMediaStreamSource: () => ({ connect: () => worklet }),
  };

  browser.replace(globalThis, "AudioContext", function () {
    return audio;
  });
  browser.replace(globalThis, "AudioWorkletNode", function () {
    return worklet;
  });

  const hook = renderHook(() =>
    useRealtimeVoice({
      transportFactory: () =>
        Object.assign(harness.transportFactory(), {
          localStream: { getAudioTracks: () => [mic] },
          replaceMicrophoneTrack: replace,
        }),
    })
  );

  await act(async () => {
    await hook.result.current.connect();
  });

  const gate = (
    type: string,
    revision = worklet.port.postMessage.mock.calls.at(-1)?.[0].revision
  ) => act(() => worklet.port.onmessage?.({ data: { type, revision, ms: 680 } }));
  const toggle = () =>
    act(async () => {
      hook.result.current.background!.toggle();
    });
  const emit = (type: string) => act(() => harness.transport.emit({ type }));

  return { ...hook, mic, filtered, replace, worklet, audio, gate, toggle, emit, harness };
}

describe("background voice", () => {
  test("attaches only the filtered track, keeps its session and returns to the live microphone", async () => {
    const { result, mic, filtered, replace, audio, toggle, gate, harness } = await liveCall();
    await toggle();
    expect(result.current.background?.state).toBe("learning");
    expect(replace.mock.calls).toEqual([[null], [filtered]]);

    gate("retry");
    expect(result.current.background?.state).toBe("retry");
    gate("ready");
    gate("rejected");
    await act(async () => {
      jest.advanceTimersByTime(SPEAK_IDLE_PAUSE_MS + 1);
    });
    expect(result.current.background?.state).toBe("waiting");
    expect(result.current.connected).toBe(true);
    expect(result.current.sendTextEvent("do not wake")).toBe(false);
    expect(harness.transport.sent).toEqual([{ type: "input_audio_buffer.clear" }]);

    await toggle();
    expect(replace.mock.calls.at(-1)?.[0]).toBe(mic);
    expect(result.current.background?.state).toBe("off");
    expect(filtered.stop).toHaveBeenCalledTimes(1);
    expect(audio.close).toHaveBeenCalledTimes(1);
    expect(harness.callsTo("session")).toHaveLength(1);
    expect(harness.callsTo("end")).toHaveLength(0);
    await act(async () => {
      jest.advanceTimersByTime(SPEAK_IDLE_PAUSE_MS);
    });
    expect(result.current.paused).toBe(true);
  });

  test("keeps playback out of the detector even when response.done comes first", async () => {
    const { result, filtered, worklet, gate, toggle, emit, harness } = await liveCall();
    await toggle();
    gate("ready");
    gate("accepted");
    expect(result.current.background?.state).toBe("sending");
    emit("input_audio_buffer.speech_started");
    emit("input_audio_buffer.speech_stopped");
    emit("response.created");
    emit("output_audio_buffer.started");
    emit("response.done");
    expect(filtered.enabled).toBe(false);
    expect(worklet.port.postMessage.mock.calls.at(-1)?.[0].blocked).toBe(true);
    emit("output_audio_buffer.stopped");
    expect(filtered.enabled).toBe(true);
    expect(result.current.background?.state).toBe("waiting");
    expect(harness.transport.sent.some((event) => event.type === "response.create")).toBe(false);
  });

  test("mute silences both tracks immediately and discards delayed events on unmute", async () => {
    const { result, mic, filtered, worklet, gate, toggle, emit, harness } = await liveCall();
    await toggle();
    gate("ready");
    gate("accepted");
    const previous = worklet.port.postMessage.mock.calls.at(-1)![0].revision;

    act(() => result.current.background!.setMuted(true));
    expect(mic.enabled).toBe(false);
    expect(filtered.enabled).toBe(false);
    act(() => result.current.background!.setMuted(false));
    gate("accepted", previous);
    emit("response.created");
    expect(harness.transport.sent.at(-1)).toEqual({ type: "response.cancel" });
    expect(result.current.background?.state).toBe("waiting");
    expect(filtered.enabled).toBe(true);
  });

  test("only an unmuted return to the live mic may rejoin after a reload", async () => {
    const { result, mic, toggle } = await liveCall();
    await toggle();
    expect(readMicIntent(startedAt)).toBe("held");
    await toggle();
    expect(readMicIntent(startedAt)).toBe("live");

    await toggle();
    act(() => result.current.background!.setMuted(true));
    await toggle();
    expect(mic.enabled).toBe(false);
    expect(readMicIntent(startedAt)).toBe("held");
  });

  test("End during setup closes capture before a late worklet can attach", async () => {
    const { result, harness, mic, audio, replace, toggle } = await liveCall();
    const loading = deferred();
    audio.audioWorklet.addModule.mockImplementation(() => loading.promise);
    await toggle();
    expect(mic.enabled).toBe(false);
    expect(result.current.background?.state).toBe("starting");
    await act(async () => {
      await result.current.disconnect();
      loading.resolve();
    });
    expect(audio.close).toHaveBeenCalledTimes(1);
    expect(harness.transport.closed).toBe(true);
    expect(replace.mock.calls).toEqual([[null]]);
    expect(result.current.background).toBeUndefined();
  });

  test("lost access pauses with both tracks closed and suppresses automatic live rejoin", async () => {
    const { result, mic, filtered, harness, toggle } = await liveCall();
    await toggle();
    act(() => {
      mic.dispatchEvent(new Event("ended"));
    });
    expect(result.current.paused).toBe(true);
    expect(filtered.stop).toHaveBeenCalledTimes(1);
    expect(harness.transport.closed).toBe(true);
    expect(await result.current.resumeIfActive()).toBe(false);
    expect(harness.callsTo("session")).toHaveLength(1);
  });

  test("a failed replacement never restores live sound behind the user's back", async () => {
    const { result, replace, mic, toggle, harness } = await liveCall();
    replace.mockRejectedValueOnce(new Error("unavailable"));
    await toggle();
    expect(result.current.paused).toBe(true);
    expect(mic.enabled).toBe(false);
    expect(harness.transport.closed).toBe(true);
    expect(replace).toHaveBeenCalledTimes(1);
  });

  test("late responses, playback and tool requests cannot start a turn while waiting", async () => {
    const { result, toggle, gate, emit, harness } = await liveCall();
    await toggle();
    gate("ready");
    emit("input_audio_buffer.speech_started");
    emit("response.created");
    emit("output_audio_buffer.started");
    act(() =>
      harness.transport.emit({
        type: "response.function_call_arguments.done",
        call_id: "old",
        name: "read_stage",
      })
    );
    expect(harness.callsTo("tool")).toHaveLength(0);
    expect(harness.transport.sent.map(({ type }) => type)).toEqual([
      "input_audio_buffer.clear",
      "response.cancel",
      "output_audio_buffer.clear",
    ]);
    expect(result.current.phase).toBe("idle");
    expect(result.current.background?.state).toBe("waiting");
  });

  test("an accepted turn can run a tool and continue into a spoken answer", async () => {
    const { result, toggle, gate, emit, harness } = await liveCall();
    await toggle();
    gate("ready");
    gate("accepted");
    emit("input_audio_buffer.speech_started");
    emit("input_audio_buffer.speech_stopped");
    emit("response.created");
    await act(async () => {
      harness.transport.emit({
        type: "response.function_call_arguments.done",
        call_id: "current",
        name: "read_stage",
      });
      harness.transport.emit({ type: "response.done" });
    });
    expect(harness.callsTo("tool")).toHaveLength(1);
    // The shared response gate may also attach a correlation event_id.
    expect(harness.transport.sent.filter((event) => event.type === "response.create")).toHaveLength(
      1
    );
    expect(harness.transport.sent.at(-1)).toMatchObject({ type: "response.create" });
    emit("response.created");
    expect(result.current.phase).toBe("speaking");
  });

  test("a tool that finishes before the reply does still gets its spoken answer", async () => {
    const { gate, toggle, emit, harness } = await liveCall();
    const creates = () => harness.transport.sent.filter((e) => e.type === "response.create");
    const cancels = () => harness.transport.sent.filter((e) => e.type === "response.cancel");

    await toggle();
    gate("ready");
    gate("accepted");
    emit("input_audio_buffer.speech_started");
    emit("input_audio_buffer.speech_stopped");
    emit("response.created");
    emit("output_audio_buffer.started");
    await act(async () => {
      harness.transport.emit({
        type: "response.function_call_arguments.done",
        call_id: "fast",
        name: "search_memories",
        arguments: "{}",
      });
    });
    // Only one response at a time: the follow-up waits for this one to end.
    expect(creates()).toHaveLength(0);
    emit("response.done");
    expect(creates()).toHaveLength(1);

    emit("output_audio_buffer.stopped");
    emit("response.created");
    emit("output_audio_buffer.started");
    expect(cancels()).toHaveLength(0);
    expect(harness.transport.sent.some((e) => e.type === "output_audio_buffer.clear")).toBe(false);
  });

  test("setup and wake timeouts fail closed without restoring the raw track", async () => {
    const { result, toggle, gate, mic, replace, filtered } = await liveCall();
    await toggle();
    gate("ready");
    gate("accepted");
    act(() => {
      jest.advanceTimersByTime(5100);
    });
    expect(result.current.background?.state).toBe("waiting");
    expect(replace.mock.calls).toEqual([[null], [filtered]]);
    const restoring = deferred();
    replace.mockImplementationOnce(() => restoring.promise);
    await toggle();
    expect(mic.enabled).toBe(false);
    expect(filtered.enabled).toBe(false);
    act(() => {
      jest.advanceTimersByTime(8100);
    });
    expect(result.current.paused).toBe(true);
    await act(async () => {
      restoring.resolve();
    });
    expect(mic.enabled).toBe(false);
    expect(result.current.background).toBeUndefined();
  });

  test("page hide releases the session and never reopens a live microphone automatically", async () => {
    const { result, toggle, harness, audio } = await liveCall();
    await toggle();
    act(() => {
      window.dispatchEvent(new window.Event("pagehide"));
    });
    expect(result.current.paused).toBe(true);
    expect(audio.close).toHaveBeenCalledTimes(1);
    expect(harness.callsTo("end")).toHaveLength(1);
    expect(await result.current.resumeIfActive()).toBe(false);
  });

  test("telemetry only names tools from the server's closed list", () => {
    expect(backgroundToolMetric("search_memories")).toBe("speak:tool:search_memories");
    expect(backgroundToolMetric("unknown or secret text")).toBe("speak:tool");
  });
});
