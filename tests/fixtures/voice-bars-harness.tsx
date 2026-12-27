import { useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";

import { chatContextValue } from "./browser-lab";

import { CoreInput } from "@/components/chat/core-input";
import { VoiceLiveBarHost } from "@/components/voice/voice-live-bar-host";
import { VoiceLiveBarPageAnchor } from "@/components/voice/voice-live-bar-page-anchor";
import {
  VoiceSessionContext,
  type VoiceSessionValue,
} from "@/components/voice/voice-session-provider";
import { DEFAULT_COMPOSER_MODEL } from "@/lib/chat/composer-tool-defaults";
import { ChatContext } from "@/lib/context/chat-context";
import { TTSDockBar, TTSProvider, useTTSContext } from "@/lib/context/tts-context";
import { DEFAULT_SPEAK_MODALITIES } from "@/lib/schemas/speak-modalities";
import { EMPTY_VOICE_VISUAL_STATE } from "@/lib/speak/voice-visual-state";

/**
 * The read-aloud bar and the live voice bar around the shipped CoreInput, for
 * tests/e2e/voice-bars.spec.ts. Everything the bars do is real: the TTS provider and hook, the
 * dock, the composer's drawer slot and the live bar host. Faked: the voice session (no mic, no
 * connection), the speech endpoint, and media playback, which headless engines cannot do alike.
 *
 * Query params: `steer=1` adds the steer tab beside the bars (phone widths); `composer=0` drops
 * the composer, so both bars use their page fallbacks.
 */
type VoiceMode = "off" | "connecting" | "live" | "paused";

type HarnessWindow = {
  __voice: (mode: VoiceMode) => void;
  /** Hold the next speech response until `__releaseSpeech` is called. */
  __holdSpeech: boolean;
  __releaseSpeech: () => void;
  __calls: {
    speech: number;
    microphone: number;
    resume: number;
    end: number;
    /** `play()` calls for a synthesized clip; the silent unlock clip is not counted. */
    clipPlays: number;
  };
};

const w = window as unknown as HarnessWindow;

w.__calls = { speech: 0, microphone: 0, resume: 0, end: 0, clipPlays: 0 };
w.__holdSpeech = false;
w.__releaseSpeech = () => {};

const CLIP_SECONDS = 100;

function installFakes() {
  // The blob path is the one every engine shares.
  Reflect.deleteProperty(window, "MediaSource");

  const playing = new WeakSet<HTMLMediaElement>();
  const times = new WeakMap<HTMLMediaElement, number>();
  const sources = new WeakMap<HTMLMediaElement, string>();
  const media = HTMLMediaElement.prototype;
  const emit = (el: HTMLMediaElement, ...types: string[]) =>
    queueMicrotask(() => types.forEach((type) => el.dispatchEvent(new Event(type))));
  const isClip = (el: HTMLMediaElement) => el.src.startsWith("blob:");

  Object.defineProperties(media, {
    // Never handed to the engine, which would try to decode the synthetic clip and fail.
    src: {
      configurable: true,
      get(this: HTMLMediaElement) {
        return sources.get(this) ?? "";
      },
      set(this: HTMLMediaElement, value: string) {
        sources.set(this, value);
      },
    },
    duration: { configurable: true, get: (): number => CLIP_SECONDS },
    paused: {
      configurable: true,
      get(this: HTMLMediaElement) {
        return !playing.has(this);
      },
    },
    currentTime: {
      configurable: true,
      get(this: HTMLMediaElement) {
        return times.get(this) ?? 0;
      },
      set(this: HTMLMediaElement, value: number) {
        times.set(this, value);
        emit(this, "timeupdate");
      },
    },
  });
  media.play = function play() {
    if (isClip(this)) w.__calls.clipPlays += 1;
    playing.add(this);
    emit(this, "play");

    return Promise.resolve();
  };
  media.pause = function pause() {
    if (!playing.delete(this)) return;
    emit(this, "pause");
  };
  media.load = function load() {
    playing.delete(this);
    times.set(this, 0);
    if (isClip(this)) emit(this, "loadedmetadata", "durationchange");
  };

  const realFetch = window.fetch.bind(window);

  window.fetch = async (input, init) => {
    if (!String(input).includes("/api/ai/tts-v2")) return realFetch(input, init);
    w.__calls.speech += 1;
    if (w.__holdSpeech) await new Promise<void>((resolve) => (w.__releaseSpeech = resolve));

    return new Response(`${JSON.stringify({ audioBase64: btoa("synthetic") })}\n`);
  };

  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: async () => {
        w.__calls.microphone += 1;
        throw new Error("The harness has no microphone");
      },
      enumerateDevices: async () => [],
    },
  });
}

installFakes();

const params = new URLSearchParams(window.location.search);
const withComposer = params.get("composer") !== "0";
const withSteer = params.get("steer") === "1";
const noop = () => {};

function ReadAloudButton() {
  const { speak } = useTTSContext();

  return (
    <button
      className="organic-focus min-h-11 rounded-xl px-inset-md text-sm"
      type="button"
      onClick={() => speak("Start at the harbor and follow the cliff path.")}
    >
      Read aloud
    </button>
  );
}

function Harness() {
  const modelRef = useRef(DEFAULT_COMPOSER_MODEL);
  const [mode, setMode] = useState<VoiceMode>("off");
  const [barContainer, setBarContainer] = useState<HTMLElement | null>(null);
  const [barPageAnchor, setBarPageAnchor] = useState<HTMLElement | null>(null);

  w.__voice = setMode;

  const session = useMemo<VoiceSessionValue>(
    () => ({
      stage: false,
      phase: mode === "live" ? "listening" : "idle",
      connected: mode === "live",
      connecting: mode === "connecting",
      paused: mode === "paused",
      error: null,
      sessionId: null,
      threadId: null,
      resumedThread: null,
      budget: null,
      transcript: [],
      caption: { role: "system", text: "" },
      personaTurn: null,
      startedAt: mode === "live" ? Date.now() : null,
      localStream: null,
      remoteStream: null,
      visual: EMPTY_VOICE_VISUAL_STATE,
      screenContext: null,
      modalities: DEFAULT_SPEAK_MODALITIES,
      setModalities: noop,
      memoryEnabled: true,
      setMemoryEnabled: noop,
      connect: () => setMode("live"),
      startNew: () => setMode("live"),
      resume: () => {
        w.__calls.resume += 1;
        setMode("connecting");
      },
      speakToSubagent: async () => {},
      disconnect: () => {
        w.__calls.end += 1;
        setMode("off");
      },
      resetSession: noop,
      sendSubagentProgress: async () => false,
      sendSubagentMilestone: async () => false,
      sendTextEvent: () => false,
      setScreenSurface: noop,
      setBarContainer,
      setBarPageAnchor,
      suppressHostBar: false,
      setSuppressHostBar: noop,
    }),
    [mode]
  );

  return (
    <ChatContext.Provider value={chatContextValue}>
      <TTSProvider>
        <VoiceSessionContext.Provider value={session}>
          <main>
            <VoiceLiveBarPageAnchor />
            <div className="relative flex h-dvh flex-col">
              <div className="min-h-0 flex-1 overflow-y-auto">
                <div className="mx-auto flex max-w-3xl flex-col gap-stack-md p-inset-md text-sm">
                  <p>Which route works best for a two-day walk along the coast?</p>
                  <p>
                    Start at the harbor and follow the cliff path. Take the lower trail back at low
                    tide, and leave an hour for the lighthouse on the second day.
                  </p>
                  <div className="flex gap-inline-sm">
                    <ReadAloudButton />
                    <button
                      className="organic-focus min-h-11 rounded-xl px-inset-md text-sm"
                      type="button"
                      onClick={() => setMode("live")}
                    >
                      Start voice
                    </button>
                  </div>
                </div>
              </div>
              {withComposer ? (
                <div className="mx-auto w-full max-w-3xl p-inset-md" data-harness-composer="">
                  <CoreInput
                    experience="arcadia"
                    modelRef={modelRef}
                    useWebSearchRef={{ current: false }}
                    useMemoriesRef={{ current: false }}
                    useSpeechFriendlyRef={{ current: false }}
                    defaultWebSearch={false}
                    defaultMemories={false}
                    sendMessage={async () => {}}
                    stop={async () => {}}
                    status="ready"
                    featureHints={false}
                    showContextBudget={false}
                    {...(withSteer ? { onSecondarySubmit: noop } : {})}
                  />
                </div>
              ) : null}
              <TTSDockBar />
            </div>
          </main>
          <VoiceLiveBarHost container={barContainer} pageAnchor={barPageAnchor} />
        </VoiceSessionContext.Provider>
      </TTSProvider>
    </ChatContext.Provider>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
