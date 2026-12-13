"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

import { TTSDockLayout, ttsDockAudioSurfaceClass } from "@/components/tts/tts-dock-layout";
import { TTSPlaybackBar } from "@/components/tts/tts-playback-bar";
import { useVoiceSessionOptional } from "@/components/voice/voice-session-provider";
import { useTTS, type TTSStatus } from "@/hooks/use-tts";
import { shouldDeferAudioAutoplayToUserGesture } from "@/lib/tts/defer-audio-autoplay";

export type { TTSStatus };

export type TTSContextValue = {
  speak: (text: string) => void;
  stop: () => void;
  play: () => void;
  pause: () => void;
  status: TTSStatus;
  currentText: string | null;
  /** Mount `TTSDockBar` in `Page` so this ref attaches to `<audio>` inside the page column. */
  audioRef: RefObject<HTMLAudioElement | null>;
  /**
   * True on iOS WebKit (and iPad-as-Mac): async TTS must not call `play()`; user uses controls or a second tap.
   */
  deferPlaybackToUserGesture: boolean;
  /**
   * CoreInput's voice-drawer slot claims this so read-aloud chrome shares the live-bar layout
   * (reserves strip space, tucks behind the composer). Mic consent stays on the voice session.
   */
  setDockContainer: (el: HTMLElement | null) => void;
  /** The composer drawer node, when claimed. */
  dockContainer: HTMLElement | null;
};

const TTSContext = createContext<TTSContextValue | null>(null);

export function TTSProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const speakGenerationRef = useRef(0);
  const [currentText, setCurrentText] = useState<string | null>(null);
  const [dockContainer, setDockContainer] = useState<HTMLElement | null>(null);
  /** iOS WebKit: avoid autoplay after async TTS work — user taps play (gesture). */
  const [deferPlaybackToUserGesture] = useState(() => shouldDeferAudioAutoplayToUserGesture());

  const { prime, streamAudio, status, play, pause, close } = useTTS({
    audioRef,
    autoplay: !deferPlaybackToUserGesture,
    showNativeControls: false,
  });

  const speak = useCallback(
    (text: string) => {
      setCurrentText(text);
      const gen = ++speakGenerationRef.current;

      const audio = audioRef.current;

      if (audio) {
        audio.pause(); // stop whatever's playing — synchronous, fine
        prime(); // bless the element while still in gesture stack
      }

      void (async () => {
        // Don't call close() here — it does audio.src = ""; audio.load()
        // which is redundant (streamAudio sets its own src) and risks
        // interfering with the prime on some WebKit builds.
        if (gen !== speakGenerationRef.current) return;
        await streamAudio({ text });
      })();
    },
    [streamAudio, prime, audioRef]
  );

  const stop = useCallback(() => {
    speakGenerationRef.current += 1;
    setCurrentText(null);
    void close();
  }, [close]);

  const value = useMemo(
    () => ({
      speak,
      stop,
      play,
      pause,
      status,
      currentText,
      audioRef,
      deferPlaybackToUserGesture,
      setDockContainer,
      dockContainer,
    }),
    [
      speak,
      stop,
      play,
      pause,
      status,
      currentText,
      audioRef,
      deferPlaybackToUserGesture,
      dockContainer,
    ]
  );

  return <TTSContext.Provider value={value}>{children}</TTSContext.Provider>;
}

/**
 * Renders the glass TTS transport + hidden `<audio>` inside a `relative` page shell
 * (e.g. [`Page`](components/layout/page.tsx)).
 * Mount once at the end of that shell so the no-composer fallback is relative to the page column.
 * When CoreInput claims the voice-drawer slot, chrome portals there instead of covering the composer.
 */
export function TTSDockBar() {
  const {
    audioRef,
    stop,
    play,
    pause,
    status,
    currentText,
    deferPlaybackToUserGesture,
    dockContainer,
  } = useTTSContext();
  const voice = useVoiceSessionOptional();
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  const showPlayer = currentText !== null || status !== "ready";
  // Live voice owns the shared drawer; never stack two players. Mic consent stays independent.
  const voiceOccupiesDrawer = Boolean(
    voice && (voice.connected || voice.connecting || voice.paused) && !voice.suppressHostBar
  );
  const showChrome = showPlayer && !voiceOccupiesDrawer;
  const useComposerDrawer = Boolean(dockContainer);

  const audio = (
    <>
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- TTS playback sink only; no captions stream */}
      <audio
        ref={audioRef}
        preload="none"
        className={ttsDockAudioSurfaceClass(showPlayer)}
        aria-hidden={!showPlayer}
      />
    </>
  );

  const controls = (
    <TTSPlaybackBar
      audioRef={audioRef}
      deferPlaybackToUserGesture={deferPlaybackToUserGesture}
      status={status}
      onPause={pause}
      onPlay={play}
      onStop={stop}
    />
  );

  // Audio stays in the page tree so docking never remounts the sink.
  if (mounted && useComposerDrawer && dockContainer) {
    return (
      <>
        <div className="contents">{audio}</div>
        {createPortal(
          <TTSDockLayout
            show={showChrome}
            variant="composerDrawer"
            audio={null}
            controls={controls}
          />,
          dockContainer
        )}
      </>
    );
  }

  return <TTSDockLayout show={showChrome} variant="pageBottom" audio={audio} controls={controls} />;
}

export function useTTSContext(): TTSContextValue {
  const ctx = useContext(TTSContext);

  if (!ctx) {
    throw new Error("useTTSContext must be used within TTSProvider");
  }

  return ctx;
}

export function useTTSOptional(): TTSContextValue | null {
  return useContext(TTSContext);
}
