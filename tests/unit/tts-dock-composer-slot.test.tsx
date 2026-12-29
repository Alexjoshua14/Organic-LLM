import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import { act, cleanup, waitFor } from "@testing-library/react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { render } from "../helpers/render";

import * as useTtsModule from "@/hooks/use-tts";
import { CoreInputVoiceDrawerSlot } from "@/components/voice/core-input-voice-drawer-slot";
import {
  VoiceSessionContext,
  type VoiceSessionValue,
} from "@/components/voice/voice-session-provider";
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

function SpeakOnce({ text = "Hello from the dock test" }: { text?: string }) {
  const { speak } = useTTSContext();
  const once = useRef(false);

  useEffect(() => {
    if (once.current) return;
    once.current = true;
    speak(text);
  }, [speak, text]);

  return null;
}

function SpeakProbe({
  onReady,
}: {
  onReady: (api: { speak: (text: string) => void; currentText: string | null }) => void;
}) {
  const { speak, currentText } = useTTSContext();

  useEffect(() => {
    onReady({ speak, currentText });
  }, [speak, currentText, onReady]);

  return null;
}

describe("TTS dock shares the CoreInput voice drawer", () => {
  let restoreTts: (() => void) | undefined;
  let streamAudio: ReturnType<typeof mock>;
  let close: ReturnType<typeof mock>;
  let ttsStatus: useTtsModule.TTSStatus;

  beforeEach(() => {
    ttsStatus = "ready";
    streamAudio = mock(async () => {
      ttsStatus = "playing";
    });
    close = mock(async () => {
      ttsStatus = "ready";
    });

    const stub = spyOn(useTtsModule, "useTTS").mockImplementation(() => ({
      get status() {
        return ttsStatus;
      },
      prime: noop,
      streamAudio,
      play: noop,
      pause: noop,
      close,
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

  test("keeps the same audio element when the composer appears and disappears", async () => {
    const tree = (show: boolean) => (
      <TTSProvider>
        <VoiceShell live={false}>
          {show && <CoreInputVoiceDrawerSlot />}
          <SpeakOnce />
          <TTSDockBar />
        </VoiceShell>
      </TTSProvider>
    );
    const view = render(tree(false));
    const audio = document.querySelector("audio");

    expect(audio).toBeTruthy();
    view.rerender(tree(true));
    await waitFor(() =>
      expect(document.querySelector("[data-tts-dock-variant='composerDrawer']")).toBeTruthy()
    );
    expect(document.querySelector("audio")).toBe(audio);
    view.rerender(tree(false));
    await waitFor(() =>
      expect(document.querySelector("[data-tts-dock-variant='pageBottom']")).toBeTruthy()
    );
    expect(document.querySelector("audio")).toBe(audio);
    expect(streamAudio).toHaveBeenCalledTimes(1);
  });

  test("read-aloud chrome portals into the drawer slot above the composer", async () => {
    const view = render(
      <TTSProvider>
        <VoiceShell live={false}>
          <div className="relative" data-core-input-root="">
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
          <div className="relative" data-core-input-root="">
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

  test("read aloud refused while mic is live for the shared drawer", async () => {
    let latestText: string | null = "unset";
    let speakOnce: ((text: string) => void) | null = null;
    const tried = { current: false };

    function RefuseProbe() {
      const { speak, currentText } = useTTSContext();

      useEffect(() => {
        latestText = currentText;
        speakOnce = speak;
      }, [speak, currentText]);

      return null;
    }

    render(
      <TTSProvider>
        <VoiceShell live>
          <div className="relative" data-core-input-root="">
            <CoreInputVoiceDrawerSlot />
            <RefuseProbe />
            <TTSDockBar />
          </div>
        </VoiceShell>
      </TTSProvider>
    );

    await waitFor(() => {
      expect(document.querySelector("audio")).toBeTruthy();
      expect(speakOnce).toBeTruthy();
    });

    // Dock bar must report occupancy before we attempt speak.
    await waitFor(() => {
      if (!tried.current && speakOnce) {
        tried.current = true;
        speakOnce("Should not start hidden");
      }
      expect(streamAudio).not.toHaveBeenCalled();
      expect(latestText).toBeNull();
    });
  });

  test("live voice takeover stops in-flight read aloud so audio cannot keep playing hidden", async () => {
    let setLive: ((next: boolean) => void) | null = null;
    let api: { speak: (text: string) => void; currentText: string | null } | null = null;

    function ControllableVoice({ children }: { children: ReactNode }) {
      const [live, setLiveState] = useState(false);
      const [, setBarContainer] = useState<HTMLElement | null>(null);

      useEffect(() => {
        setLive = setLiveState;
      }, []);

      const value = live ? liveVoice(setBarContainer) : idleVoice(setBarContainer);

      return <VoiceSessionContext.Provider value={value}>{children}</VoiceSessionContext.Provider>;
    }

    render(
      <TTSProvider>
        <ControllableVoice>
          <div className="relative" data-core-input-root="">
            <CoreInputVoiceDrawerSlot />
            <SpeakProbe
              onReady={(next) => {
                api = next;
              }}
            />
            <TTSDockBar />
          </div>
        </ControllableVoice>
      </TTSProvider>
    );

    await waitFor(() => {
      expect(api).toBeTruthy();
    });

    act(() => {
      api!.speak("Playing then interrupted");
    });

    await waitFor(() => {
      expect(streamAudio).toHaveBeenCalled();
      expect(api?.currentText).toBe("Playing then interrupted");
    });

    const closesBefore = close.mock.calls.length;

    act(() => {
      setLive?.(true);
    });

    await waitFor(() => {
      expect(api?.currentText).toBeNull();
      expect(close.mock.calls.length).toBeGreaterThan(closesBefore);
    });
  });

  test("absolute pageBottom fallback does not cover CoreInput while drawer claim is missing", async () => {
    const view = render(
      <TTSProvider>
        <VoiceShell live={false}>
          <div className="relative" data-core-input-root="">
            {/* CoreInput present but drawer slot not mounted — must not paint pageBottom over composer */}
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
    expect(document.querySelector("[data-tts-dock-variant='pageBottom'] .group")).toBeNull();
  });
});
