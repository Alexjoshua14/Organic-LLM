import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { act, renderHook } from "@testing-library/react";

import { useRealtimeVoice } from "@/hooks/use-realtime-voice";
import {
  ACTIVE_RESPONSE_ERROR_CODE,
  RESPONSE_GATE_FALLBACK_MS,
  TOOL_CALL_FAILED_RESULT,
} from "@/lib/speak/response-gate";
import type { StageTurnSettings } from "@/lib/stage/schema";
import { createVoiceIdleTimer, SPEAK_IDLE_PAUSE_MS } from "@/lib/speak/voice-idle";
import {
  createRealtimeVoiceHarness,
  deferred,
  speakReply,
  SPEAK_TEST_THREAD_ID,
  type RealtimeVoiceHarness,
} from "../helpers/mock-realtime-voice";
import { ensureDom } from "../helpers/render";

ensureDom();

/**
 * Everything here runs on fake timers against the production window, so "19.999s is not enough,
 * 20s is" is asserted exactly rather than approximated with short real sleeps.
 */
const WINDOW = SPEAK_IDLE_PAUSE_MS;
const JUST_UNDER = WINDOW - 1;

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("SPEAK_IDLE_PAUSE_MS", () => {
  test("stays inside the approved 15–20s range", () => {
    expect(WINDOW).toBeGreaterThanOrEqual(15_000);
    expect(WINDOW).toBeLessThanOrEqual(20_000);
  });
});

describe("createVoiceIdleTimer", () => {
  function timer() {
    let fired = 0;
    const t = createVoiceIdleTimer({ onIdle: () => fired++ });

    return { t, fired: () => fired };
  }

  test("defaults to the production window", () => {
    const { t, fired } = timer();

    t.reset();
    jest.advanceTimersByTime(JUST_UNDER);
    expect(fired()).toBe(0);

    jest.advanceTimersByTime(1);
    expect(fired()).toBe(1);
  });

  test("fires once, not on every window after", () => {
    const { t, fired } = timer();

    t.reset();
    jest.advanceTimersByTime(WINDOW * 5);

    expect(fired()).toBe(1);
  });

  test("never fires while any activity is open", () => {
    const { t, fired } = timer();

    t.reset();
    t.begin("response");
    t.begin("playback");
    t.end("response");
    jest.advanceTimersByTime(WINDOW * 5);

    expect(fired()).toBe(0);
    t.stop();
  });

  test("restarts from zero when the last activity ends, rather than accumulating", () => {
    const { t, fired } = timer();

    t.reset();
    jest.advanceTimersByTime(WINDOW - 5_000);
    t.begin("user-speech");
    t.end("user-speech");
    jest.advanceTimersByTime(JUST_UNDER);

    expect(fired()).toBe(0);

    jest.advanceTimersByTime(1);
    expect(fired()).toBe(1);
  });

  test("ignores an end with no matching begin, so a duplicate event cannot restart the clock", () => {
    const { t, fired } = timer();

    t.reset();
    jest.advanceTimersByTime(WINDOW - 5_000);
    t.end("playback");
    jest.advanceTimersByTime(5_000);

    expect(fired()).toBe(1);
  });

  test("stop cancels a pending countdown and forgets open activity", () => {
    const { t, fired } = timer();

    t.reset();
    t.begin("response");
    t.stop();
    t.end("response");
    jest.advanceTimersByTime(WINDOW * 5);

    expect(fired()).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// The hook over a fake transport
// ---------------------------------------------------------------------------

let harness: RealtimeVoiceHarness;
let restoreFetch: () => void;

beforeEach(() => {
  harness = createRealtimeVoiceHarness();
  restoreFetch = harness.install();
});

afterEach(() => {
  restoreFetch();
});

function voiceHook() {
  return renderHook(() => useRealtimeVoice({ transportFactory: harness.transportFactory }));
}

async function liveCall() {
  const hook = voiceHook();

  await act(async () => {
    await hook.result.current.connect();
  });

  expect(hook.result.current.connected).toBe(true);

  return hook;
}

/** Advances fake time inside `act`, letting the pause's async teardown settle. */
async function advance(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
}

function emit(type: string, extra: Record<string, unknown> = {}) {
  act(() => harness.transport.emit({ type, ...extra }));
}

describe("idle pause: when the countdown starts", () => {
  test("nothing counts down before a call connects", async () => {
    const { result, unmount } = voiceHook();

    await advance(WINDOW * 3);

    expect(result.current.paused).toBe(false);
    expect(harness.transports).toHaveLength(0);
    expect(harness.callsTo("end")).toHaveLength(0);
    unmount();
  });

  test("opening the connection starts the countdown", async () => {
    const { result, unmount } = await liveCall();

    await advance(JUST_UNDER);
    expect(result.current.connected).toBe(true);
    expect(result.current.paused).toBe(false);

    await advance(1);
    expect(result.current.paused).toBe(true);
    unmount();
  });
});

describe("idle pause: the 20s window", () => {
  test("pauses 20s after the model's last activity", async () => {
    const { result, unmount } = await liveCall();

    await advance(10_000);
    emit("response.created");
    emit("output_audio_buffer.started");
    emit("response.done");
    await advance(5_000);
    emit("output_audio_buffer.stopped");

    // 35s since connect, so a window measured from connect would already have fired.
    await advance(JUST_UNDER);
    expect(result.current.connected).toBe(true);

    await advance(1);
    expect(result.current.paused).toBe(true);
    unmount();
  });

  test("less than the window leaves the call connected", async () => {
    const { result, unmount } = await liveCall();

    await advance(JUST_UNDER);

    expect(result.current.connected).toBe(true);
    expect(result.current.paused).toBe(false);
    expect(harness.transport.closed).toBe(false);
    expect(harness.callsTo("end")).toHaveLength(0);
    unmount();
  });

  test("a pause ends the call: transport closed, session settled, thread kept", async () => {
    const { result, unmount } = await liveCall();

    await advance(WINDOW);

    expect(result.current.paused).toBe(true);
    expect(result.current.connected).toBe(false);
    expect(harness.transport.closed).toBe(true);
    expect(harness.callsTo("end").map((c) => c.body.sessionId)).toEqual(["session-1"]);
    expect(harness.callsTo("end")[0]!.body.usage).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      audioInputTokens: 0,
      audioOutputTokens: 0,
    });
    expect(result.current.threadId).toBe(SPEAK_TEST_THREAD_ID);
    unmount();
  });
});

describe("idle pause: sustained activity is not idle", () => {
  test("a quiet heartbeat reports zero usage instead of invoking a speech-cost estimate", async () => {
    const hook = renderHook(() =>
      useRealtimeVoice({
        transportFactory: harness.transportFactory,
        idlePauseMs: 120_000,
      })
    );

    await act(async () => {
      await hook.result.current.connect();
    });
    await advance(60_000);

    expect(harness.callsTo("heartbeat").length).toBeGreaterThan(0);
    expect(harness.callsTo("heartbeat")[0]!.body.usage).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      audioInputTokens: 0,
      audioOutputTokens: 0,
    });
    hook.unmount();
  });

  test("disconnect sends the final response usage once instead of estimating the tail", async () => {
    const hook = await liveCall();
    emit("response.done", {
      response: {
        usage: {
          input_tokens: 100,
          output_tokens: 50,
          input_token_details: { text_tokens: 100 },
          output_token_details: { text_tokens: 50 },
        },
      },
    });

    await act(async () => {
      await hook.result.current.disconnect();
    });

    expect(harness.callsTo("end")[0]!.body.usage).toMatchObject({
      inputTokens: 100,
      outputTokens: 50,
    });
    hook.unmount();
  });

  test("a user talking for longer than the window keeps the call open", async () => {
    const { result, unmount } = await liveCall();

    emit("input_audio_buffer.speech_started");
    await advance(WINDOW * 3);
    expect(result.current.connected).toBe(true);

    emit("input_audio_buffer.speech_stopped");
    await advance(JUST_UNDER);
    expect(result.current.connected).toBe(true);

    await advance(1);
    expect(result.current.paused).toBe(true);
    unmount();
  });

  test("a model answer longer than the window keeps the call open until playback drains", async () => {
    const { result, unmount } = await liveCall();

    emit("response.created");
    emit("output_audio_buffer.started");
    await advance(WINDOW * 1.5);
    // Generation is done, but on WebRTC the audio is still playing.
    emit("response.done");
    await advance(WINDOW * 1.5);
    expect(result.current.connected).toBe(true);

    emit("output_audio_buffer.stopped");
    await advance(JUST_UNDER);
    expect(result.current.connected).toBe(true);

    await advance(1);
    expect(result.current.paused).toBe(true);
    unmount();
  });

  test("the model thinking for longer than the window keeps the call open", async () => {
    const { result, unmount } = await liveCall();

    emit("response.created");
    await advance(WINDOW * 3);
    expect(result.current.connected).toBe(true);

    emit("response.done");
    await advance(WINDOW);
    expect(result.current.paused).toBe(true);
    unmount();
  });

  test("an interruption that clears playback restarts the countdown", async () => {
    const { result, unmount } = await liveCall();

    emit("output_audio_buffer.started");
    await advance(WINDOW * 2);
    emit("output_audio_buffer.cleared");
    await advance(JUST_UNDER);
    expect(result.current.connected).toBe(true);

    await advance(1);
    expect(result.current.paused).toBe(true);
    unmount();
  });

  test("a tool call longer than the window keeps the call open", async () => {
    const tool = deferred();

    restoreFetch();
    harness = createRealtimeVoiceHarness({
      tool: async () => {
        await tool.promise;

        return { ok: true, modelResult: { ok: true } };
      },
    });
    restoreFetch = harness.install();

    const { result, unmount } = await liveCall();

    emit("response.function_call_arguments.done", {
      call_id: "call-1",
      name: "render_gen_ui",
      arguments: "{}",
    });
    emit("response.done");
    await advance(WINDOW * 3);
    expect(result.current.connected).toBe(true);

    await act(async () => {
      tool.resolve();
    });
    expect(harness.transport.sent.some((e) => e.type === "response.create")).toBe(true);

    await advance(JUST_UNDER);
    expect(result.current.connected).toBe(true);

    await advance(1);
    expect(result.current.paused).toBe(true);
    unmount();
  });
});

describe("idle pause: ending and resuming", () => {
  test("ending the call clears the countdown and shuts the connection down", async () => {
    const { result, unmount } = await liveCall();

    await advance(10_000);
    // The idle countdown and the heartbeat interval.
    expect(jest.getTimerCount()).toBe(2);

    await act(async () => {
      await result.current.disconnect();
    });

    expect(jest.getTimerCount()).toBe(0);
    expect(result.current.connected).toBe(false);
    expect(result.current.paused).toBe(false);
    expect(harness.transport.closed).toBe(true);
    expect(harness.callsTo("end").map((c) => c.body.sessionId)).toEqual(["session-1"]);

    // The countdown is gone: nothing fires, nothing settles twice, the bar does not come back.
    await advance(WINDOW * 3);
    expect(result.current.paused).toBe(false);
    expect(harness.callsTo("end")).toHaveLength(1);
    unmount();
  });

  test("resume reconnects on the paused thread and restarts the countdown", async () => {
    const { result, unmount } = await liveCall();

    await advance(WINDOW);
    expect(result.current.paused).toBe(true);

    await act(async () => {
      await result.current.resume();
    });

    const mints = harness.callsTo("session");

    expect(mints).toHaveLength(2);
    expect(mints[1]!.body.threadId).toBe(SPEAK_TEST_THREAD_ID);
    // A fresh session on that thread, not a rejoin of the settled one.
    expect(mints[1]!.body.resumeSessionId).toBeUndefined();
    expect(result.current.connected).toBe(true);
    expect(result.current.paused).toBe(false);
    expect(result.current.sessionId).toBe("session-2");
    expect(harness.transports).toHaveLength(2);

    await advance(JUST_UNDER);
    expect(result.current.connected).toBe(true);

    await advance(1);
    expect(result.current.paused).toBe(true);
    unmount();
  });

  test("a failed resume stays paused so the bar can offer another try", async () => {
    restoreFetch();
    harness = createRealtimeVoiceHarness({
      session: (_body, n) =>
        n === 1
          ? {
              clientSecret: "secret",
              sessionId: "session-1",
              model: "gpt-realtime-2.1-mini",
              threadId: SPEAK_TEST_THREAD_ID,
            }
          : speakReply(402, { error: "Speak Realtime budget exceeded" }),
    });
    restoreFetch = harness.install();

    const { result, unmount } = await liveCall();

    await advance(WINDOW);
    await act(async () => {
      await result.current.resume();
    });

    expect(result.current.connected).toBe(false);
    expect(result.current.paused).toBe(true);
    expect(result.current.error).toBe("Speak Realtime budget exceeded");
    unmount();
  });

  test("ending a paused call dismisses it without settling the session twice", async () => {
    const { result, unmount } = await liveCall();

    await advance(WINDOW);
    await act(async () => {
      await result.current.disconnect();
    });

    expect(result.current.paused).toBe(false);
    expect(harness.callsTo("end")).toHaveLength(1);
    unmount();
  });
});

function functionOutputs(transport: { sent: Array<Record<string, unknown>> }) {
  return transport.sent
    .filter((e) => e.type === "conversation.item.create")
    .map((e) => (e.item as { type?: string; output?: string } | undefined))
    .filter((item) => item?.type === "function_call_output");
}

function responseCreates(transport: { sent: Array<Record<string, unknown>> }) {
  return transport.sent.filter((e) => e.type === "response.create");
}

describe("response gate and failed tool results", () => {
  test("a rejected tool fetch still answers the model and asks for a spoken reply", async () => {
    restoreFetch();
    harness = createRealtimeVoiceHarness({
      tool: () => {
        throw new Error("network down");
      },
    });
    restoreFetch = harness.install();

    const { result, unmount } = await liveCall();

    emit("response.function_call_arguments.done", {
      call_id: "call-fail",
      name: "render_gen_ui",
      arguments: "{}",
    });
    await act(async () => {});

    const outputs = functionOutputs(harness.transport);

    expect(outputs).toHaveLength(1);
    expect(JSON.parse(outputs[0]!.output!)).toEqual(TOOL_CALL_FAILED_RESULT);
    expect(responseCreates(harness.transport)).toHaveLength(1);
    expect(result.current.error).toBe("network down");
    unmount();
  });

  test("a non-OK tool response without modelResult still gets an error output", async () => {
    restoreFetch();
    harness = createRealtimeVoiceHarness({
      tool: () => speakReply(500, { error: "upstream" }),
    });
    restoreFetch = harness.install();

    const { unmount } = await liveCall();

    emit("response.function_call_arguments.done", {
      call_id: "call-500",
      name: "render_gen_ui",
      arguments: "{}",
    });
    await act(async () => {});

    const outputs = functionOutputs(harness.transport);

    expect(JSON.parse(outputs[0]!.output!)).toEqual(TOOL_CALL_FAILED_RESULT);
    expect(responseCreates(harness.transport)).toHaveLength(1);
    unmount();
  });

  test("a tool result while a response is active defers response.create until it finishes", async () => {
    const tool = deferred();

    restoreFetch();
    harness = createRealtimeVoiceHarness({
      tool: async () => {
        await tool.promise;

        return { ok: true, modelResult: { ok: true } };
      },
    });
    restoreFetch = harness.install();

    const { unmount } = await liveCall();

    emit("response.created");
    emit("response.function_call_arguments.done", {
      call_id: "call-defer",
      name: "render_gen_ui",
      arguments: "{}",
    });
    await act(async () => {
      tool.resolve();
    });

    expect(functionOutputs(harness.transport)).toHaveLength(1);
    expect(responseCreates(harness.transport)).toHaveLength(0);

    emit("response.done");
    expect(responseCreates(harness.transport)).toHaveLength(1);
    unmount();
  });

  test("two tool results while active share one deferred create", async () => {
    const first = deferred();
    const second = deferred();
    let n = 0;

    restoreFetch();
    harness = createRealtimeVoiceHarness({
      tool: async () => {
        n += 1;
        await (n === 1 ? first : second).promise;

        return { ok: true, modelResult: { ok: true, n } };
      },
    });
    restoreFetch = harness.install();

    const { unmount } = await liveCall();

    emit("response.created");
    emit("response.function_call_arguments.done", {
      call_id: "call-a",
      name: "render_gen_ui",
      arguments: "{}",
    });
    emit("response.function_call_arguments.done", {
      call_id: "call-b",
      name: "render_gen_ui",
      arguments: "{}",
    });
    await act(async () => {
      first.resolve();
      second.resolve();
    });

    expect(functionOutputs(harness.transport)).toHaveLength(2);
    expect(responseCreates(harness.transport)).toHaveLength(0);

    emit("response.done");
    expect(responseCreates(harness.transport)).toHaveLength(1);
    unmount();
  });

  test("a deferred create falls back after the safety timeout", async () => {
    const tool = deferred();

    restoreFetch();
    harness = createRealtimeVoiceHarness({
      tool: async () => {
        await tool.promise;

        return { ok: true, modelResult: { ok: true } };
      },
    });
    restoreFetch = harness.install();

    const { unmount } = await liveCall();

    emit("response.created");
    emit("response.function_call_arguments.done", {
      call_id: "call-timeout",
      name: "render_gen_ui",
      arguments: "{}",
    });
    await act(async () => {
      tool.resolve();
    });
    expect(responseCreates(harness.transport)).toHaveLength(0);

    await advance(RESPONSE_GATE_FALLBACK_MS);
    expect(responseCreates(harness.transport)).toHaveLength(1);
    unmount();
  });

  test("teardown while a create is pending sends nothing", async () => {
    const tool = deferred();

    restoreFetch();
    harness = createRealtimeVoiceHarness({
      tool: async () => {
        await tool.promise;

        return { ok: true, modelResult: { ok: true } };
      },
    });
    restoreFetch = harness.install();

    const { result, unmount } = await liveCall();

    emit("response.created");
    emit("response.function_call_arguments.done", {
      call_id: "call-teardown",
      name: "render_gen_ui",
      arguments: "{}",
    });
    await act(async () => {
      tool.resolve();
    });
    expect(responseCreates(harness.transport)).toHaveLength(0);

    await act(async () => {
      await result.current.disconnect();
    });
    await advance(RESPONSE_GATE_FALLBACK_MS);

    expect(responseCreates(harness.transport)).toHaveLength(0);
    unmount();
  });

  test("a stale active response never delays the first create after a reconnect", async () => {
    const { result, unmount } = await liveCall();
    const first = harness.transport;

    emit("response.created");
    await act(async () => {
      await result.current.disconnect();
    });
    await act(async () => {
      await result.current.connect();
    });
    expect(harness.transport).not.toBe(first);

    emit("response.function_call_arguments.done", {
      call_id: "call-reconnect",
      name: "render_gen_ui",
      arguments: "{}",
    });
    await act(async () => {});

    expect(responseCreates(harness.transport)).toHaveLength(1);
    unmount();
  });

  test("a create refused for an active response is re-queued without an error", async () => {
    const { result, unmount } = await liveCall();

    emit("response.function_call_arguments.done", {
      call_id: "call-collide",
      name: "render_gen_ui",
      arguments: "{}",
    });
    await act(async () => {});
    const [create] = responseCreates(harness.transport);

    emit("error", {
      error: {
        code: ACTIVE_RESPONSE_ERROR_CODE,
        message: "Conversation already has an active response",
        event_id: create!.event_id,
      },
    });
    expect(result.current.error).toBeNull();
    expect(responseCreates(harness.transport)).toHaveLength(1);

    emit("response.done");
    expect(responseCreates(harness.transport)).toHaveLength(2);
    unmount();
  });

  test("a barge-in never flushes a deferred create over the user", async () => {
    const tool = deferred();

    restoreFetch();
    harness = createRealtimeVoiceHarness({
      tool: async () => {
        await tool.promise;

        return { ok: true, modelResult: { ok: true } };
      },
    });
    restoreFetch = harness.install();

    const { unmount } = await liveCall();

    emit("response.created");
    emit("response.function_call_arguments.done", {
      call_id: "call-barge",
      name: "render_gen_ui",
      arguments: "{}",
    });
    await act(async () => {
      tool.resolve();
    });
    emit("input_audio_buffer.speech_started");
    // The server cancels the interrupted response.
    emit("response.done");
    expect(responseCreates(harness.transport)).toHaveLength(0);

    // The session answers on its own, and that response sees the tool output.
    emit("input_audio_buffer.speech_stopped");
    await advance(RESPONSE_GATE_FALLBACK_MS);
    expect(responseCreates(harness.transport)).toHaveLength(0);
    unmount();
  });

  test("a failed Jev stage_turn without a model result still refetches the Stage", async () => {
    const effects: string[] = [];

    restoreFetch();
    harness = createRealtimeVoiceHarness({
      tool: () => speakReply(500, { error: "upstream" }),
    });
    restoreFetch = harness.install();

    const hook = renderHook(() =>
      useRealtimeVoice({
        transportFactory: harness.transportFactory,
        onClientEffects: (next) => effects.push(...next.map((effect) => effect.type)),
      })
    );

    await act(async () => {
      await hook.result.current.connect({ stageSettings: { jevStage: true } as StageTurnSettings });
    });
    emit("response.function_call_arguments.done", {
      call_id: "call-jev",
      name: "stage_turn",
      arguments: "{}",
    });
    // The hook waits briefly for the utterance's transcript.
    await advance(600);

    expect(effects).toEqual(["jev_stage_changed"]);
    expect(JSON.parse(functionOutputs(harness.transport)[0]!.output!)).toEqual(TOOL_CALL_FAILED_RESULT);
    hook.unmount();
  });
});
