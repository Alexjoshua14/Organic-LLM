import type { BackgroundControl } from "@/lib/speak/background-listening";

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { act, cleanup, fireEvent, render, renderHook, within } from "@testing-library/react";

import { createRealtimeVoiceHarness } from "../helpers/mock-realtime-voice";
import { ensureDom } from "../helpers/render";

import { VoiceLiveBar } from "@/components/voice/voice-live-bar";
import { useRealtimeVoice } from "@/hooks/use-realtime-voice";
import { readMicIntent, recordMicIntent } from "@/lib/speak/mic-intent";

ensureDom();

const startedAt = 67_890;
let restoreFetch: (() => void) | undefined;

beforeEach(() => localStorage.removeItem("ol:speak:mic-intent"));

afterEach(() => {
  cleanup();
  restoreFetch?.();
  restoreFetch = undefined;
  localStorage.removeItem("ol:speak:mic-intent");
});

/** A server that still lists the call as active, as it does when the old page's `/end` is lost. */
function server() {
  const harness = createRealtimeVoiceHarness({
    session: () => ({ sessionId: "session", threadId: "thread", clientSecret: "test", startedAt }),
    active: () => ({ session: { sessionId: "session", threadId: "thread", startedAt } }),
  });

  restoreFetch = harness.install();

  return harness;
}

/** One document: its own hook and microphones, sharing storage and server with the others. */
function page(harness: ReturnType<typeof server>) {
  const mics: Array<{ enabled: boolean }> = [];
  const hook = renderHook(() =>
    useRealtimeVoice({
      transportFactory: () => {
        const mic = { enabled: true };

        mics.push(mic);

        return Object.assign(harness.transportFactory(), {
          localStream: { getAudioTracks: () => [mic] } as unknown as MediaStream,
        });
      },
    })
  );
  const run = (work: () => unknown) =>
    act(async () => {
      await work();
    });

  return { ...hook, mics, run };
}

async function mutedCall() {
  const harness = server();
  const first = page(harness);

  await first.run(() => first.result.current.connect());
  await first.run(() => first.result.current.setMuted(true));

  return { harness, first };
}

describe("rejoining after a reload", () => {
  test("a muted call opens no microphone until the user resumes it", async () => {
    const { harness } = await mutedCall();
    const next = page(harness);

    await next.run(async () => {
      expect(await next.result.current.resumeIfActive()).toBe(false);
    });
    expect(next.mics).toHaveLength(0);
    expect(harness.callsTo("session")).toHaveLength(1);
    // Another tab may still be on the call, so discovery alone never ends it.
    expect(harness.callsTo("end")).toHaveLength(0);
    expect(next.result.current.paused).toBe(true);

    await next.run(() => next.result.current.resume());
    expect(harness.callsTo("session")[1]!.body.resumeSessionId).toBe("session");
    expect(next.mics[0]!.enabled).toBe(true);
    expect(next.result.current.muted).toBe(false);
  });

  test("a live, unmuted call still rejoins", async () => {
    const harness = server();
    const first = page(harness);

    await first.run(() => first.result.current.connect());
    const next = page(harness);

    await next.run(() => next.result.current.resumeIfActive());
    expect(harness.callsTo("session")).toHaveLength(2);
    expect(next.result.current.connected).toBe(true);
  });

  test("an explicit unmute makes the call rejoinable again", async () => {
    const { first } = await mutedCall();

    expect(readMicIntent(startedAt)).toBe("held");
    await first.run(() => first.result.current.setMuted(false));
    expect(readMicIntent(startedAt)).toBe("live");
  });

  test("a call this browser has no record of stays closed but can be released", async () => {
    const harness = server();
    const next = page(harness);

    await next.run(() => next.result.current.resumeIfActive());
    expect(next.mics).toHaveLength(0);
    expect(harness.callsTo("session")).toHaveLength(0);
    expect(next.result.current.paused).toBe(true);

    await next.run(() => next.result.current.startNew());
    expect(harness.calls.map((call) => call.route).filter((r) => r !== "active")).toEqual([
      "end",
      "session",
    ]);
  });

  test("unreadable storage stays closed", async () => {
    const harness = server();

    recordMicIntent(startedAt, "live");
    const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
    const blocked = () => {
      throw new Error("blocked");
    };

    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: { getItem: blocked, setItem: blocked, removeItem: blocked },
    });
    try {
      const next = page(harness);

      await next.run(() => next.result.current.resumeIfActive());
      expect(next.mics).toHaveLength(0);
      expect(next.result.current.paused).toBe(true);
    } finally {
      Object.defineProperty(globalThis, "localStorage", original);
    }
  });

  test("ending a held call settles its server session", async () => {
    const { harness } = await mutedCall();
    const next = page(harness);

    await next.run(() => next.result.current.resumeIfActive());
    await next.run(() => next.result.current.disconnect());
    expect(harness.callsTo("end").map((call) => call.body.sessionId)).toEqual(["session"]);
    expect(next.result.current.paused).toBe(false);
  });

  test("a fresh start settles the held call before minting", async () => {
    const { harness } = await mutedCall();
    const next = page(harness);

    await next.run(() => next.result.current.resumeIfActive());
    await next.run(() => next.result.current.startNew());
    expect(harness.calls.map((call) => call.route).filter((r) => r !== "active")).toEqual([
      "session",
      "end",
      "session",
    ]);
  });

  test("leaving the page while muted ends the call instead of leaving it billing", async () => {
    const { harness, first } = await mutedCall();

    await first.run(() => window.dispatchEvent(new window.Event("pagehide")));
    expect(harness.callsTo("end")).toHaveLength(1);
    expect(first.result.current.paused).toBe(true);
    expect(first.result.current.connected).toBe(false);
  });
});

describe("live bar microphone controls", () => {
  function bar(props: Partial<Parameters<typeof VoiceLiveBar>[0]>) {
    const view = render(
      <VoiceLiveBar
        connecting={false}
        localStream={null}
        phase="idle"
        remoteStream={null}
        startedAt={null}
        onEnd={() => undefined}
        {...props}
      />
    );

    return within(view.container);
  }

  const control = (over: Partial<BackgroundControl> = {}): BackgroundControl => ({
    state: "waiting",
    muted: false,
    setMuted: () => undefined,
    toggle: () => undefined,
    ...over,
  });

  test("a muted call without background capture still offers a named unmute", () => {
    const onUnmute = mock(() => undefined);
    const ui = bar({ muted: true, onUnmute });

    fireEvent.click(ui.getByRole("button", { name: "Unmute live mic" }));
    expect(onUnmute).toHaveBeenCalledTimes(1);
  });

  test("unmuting a background call does not claim to open the live mic", () => {
    const ui = bar({ muted: true, background: control({ muted: true }) });

    expect(ui.getByRole("button", { name: "Unmute, keep listening locally" })).toBeTruthy();
    expect(ui.queryByRole("button", { name: /live mic/i })).toBeNull();
  });

  test("the background control that opens the live mic says so, beside the state", () => {
    const toggle = mock(() => undefined);
    const ui = bar({ background: control({ toggle }) });

    expect(ui.getByText("Listening locally")).toBeTruthy();
    fireEvent.click(ui.getByRole("button", { name: "Use live mic, stop background listening" }));
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});
