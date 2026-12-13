import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { cleanup, waitFor } from "@testing-library/react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { render } from "../helpers/render";

import * as useTtsModule from "@/hooks/use-tts";
import { CoreInputVoiceDrawerSlot } from "@/components/voice/core-input-voice-drawer-slot";
import { VoiceSessionContext, type VoiceSessionValue } from "@/components/voice/voice-session-provider";
import { TTSDockBar, TTSProvider, useTTSContext } from "@/lib/context/tts-context";
import { DEFAULT_SPEAK_MODALITIES } from "@/lib/schemas/speak-modalities";
import { EMPTY_VOICE_VISUAL_STATE } from "@/lib/speak/voice-visual-state";

const noop = () => {};

function idleVoice(setBarContainer: (el: HTMLElement | null) => void): VoiceSessionValue {
  return {
    stage: false,
    phase: "idle",
    connected: false,
    connecting: false,
    paused: false,
    error: null,
    sessionId: null,
    threadId: null,
    resumedThread: null,
    budget: null,
    transcript: [],
    caption: { role: "system", text: "" },
    personaTurn: null,
    startedAt: null,
    localStream: null,
    remoteStream: null,
    visual: EMPTY_VOICE_VISUAL_STATE,
    screenContext: null,
    modalities: DEFAULT_SPEAK_MODALITIES,
    setModalities: noop,
    memoryEnabled: true,
    setMemoryEnabled: noop,
    connect: noop,
    startNew: noop,
    resume: noop,
    speakToSubagent: async () => {},
    disconnect: noop,
    resetSession: noop,
    sendSubagentProgress: async () => false,
    sendSubagentMilestone: async () => false,
    sendTextEvent: () => false,
    setScreenSurface: noop,
    setBarContainer,
    setBarPageAnchor: noop,
    suppressHostBar: false,
    setSuppressHostBar: noop,
  };
}

function liveVoice(setBarContainer: (el: HTMLElement | null) => void): VoiceSessionValue {
  return {
    ...idleVoice(setBarContainer),
    phase: "listening",
    connected: true,
    startedAt: Date.now(),
  };
}

function VoiceShell({ live, children }: { live: boolean; children: ReactNode }) {
  const [, setBarContainer] = useState<HTMLElement | null>(null);
  const value = live ? liveVoice(setBarContainer) : idleVoice(setBarContainer);

  return <VoiceSessionContext.Provider value={value}>{children}</VoiceSessionContext.Provider>;
}

function SpeakOnce() {
  const { speak } = useTTSContext();
  const once = useRef(false);

  useEffect(() => {
    if (once.current) return;
    once.current = true;
    speak("Hello from the dock test");
  }, [speak]);

  return null;
}

describe("TTS dock shares the CoreInput voice drawer", () => {
  let restoreTts: (() => void) | undefined;

  beforeEach(() => {
    const stub = spyOn(useTtsModule, "useTTS").mockImplementation(() => ({
      status: "paused" as const,
      prime: noop,
      streamAudio: mock(async () => {}),
      play: noop,
      pause: noop,
      close: mock(async () => {}),
      alignment: null,
      duration: 0,
      currentTime: 0,
    }));

    restoreTts = () => stub.mockRestore();
  });

  afterEach(() => {
    cleanup();
    document.body.innerHTML = "";
    restoreTts?.();
  });

  test("read-aloud chrome portals into the drawer slot above the composer", async () => {
    const view = render(
      <TTSProvider>
        <VoiceShell live={false}>
          <div className="relative">
            <CoreInputVoiceDrawerSlot />
            <div>composer</div>
            <SpeakOnce />
            <TTSDockBar />
          </div>
        </VoiceShell>
      </TTSProvider>
    );

    await waitFor(() => {
      expect(view.getByRole("group", { name: "Read aloud player" })).toBeTruthy();
    });

    const drawer = document.querySelector("[data-core-input-media-drawer]");
    const player = view.getByRole("group", { name: "Read aloud player" });

    expect(drawer?.contains(player)).toBe(true);
    expect(player.closest("[data-tts-dock-variant='composerDrawer']")).toBeTruthy();
    expect(player.closest("[data-tts-dock-variant='pageBottom']")).toBeNull();
  });

  test("live voice hides read-aloud chrome so two players never stack", async () => {
    const view = render(
      <TTSProvider>
        <VoiceShell live>
          <div className="relative">
            <CoreInputVoiceDrawerSlot />
            <SpeakOnce />
            <TTSDockBar />
          </div>
        </VoiceShell>
      </TTSProvider>
    );

    await waitFor(() => {
      expect(document.querySelector("audio")).toBeTruthy();
    });

    expect(view.queryByRole("group", { name: "Read aloud player" })).toBeNull();
  });
});
