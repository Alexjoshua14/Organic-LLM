"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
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
import { voiceOccupiesMediaDrawer } from "@/lib/tts/voice-media-drawer";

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

/**
 * TTSProvider sits above VoiceSessionProvider in the root shell, so drawer occupancy is reported
 * from {@link TTSDockBar} (mounted under the voice session) rather than read here directly.
 */
type TTSInternalContextValue = {
  reportVoiceDrawerOccupancy: (occupied: boolean) => void;
};

const TTSInternalContext = createContext<TTSInternalContextValue | null>(null);

export function TTSProvider({ children }: { children: ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [currentText, setCurrentText] = useState<string | null>(null);
  const [dockContainer, setDockContainer] = useState<HTMLElement | null>(null);
  /** iOS WebKit: avoid autoplay after async TTS work — user taps play (gesture). */
  const [deferPlaybackToUserGesture] = useState(() => shouldDeferAudioAutoplayToUserGesture());
  const voiceOwnsDrawerRef = useRef(false);

  const { prime, streamAudio, status, play, pause, close } = useTTS({
    audioRef,
    autoplay: !deferPlaybackToUserGesture,
    showNativeControls: false,
  });

  const stop = useCallback(() => {
    setCurrentText(null);
    void close();
  }, [close]);

  // Update in the same layout pass as the voice bar. Waiting for a second render
  // leaves a window where a pending read can play with its controls already gone.
  const reportVoiceDrawerOccupancy = useCallback(
    (occupied: boolean) => {
      voiceOwnsDrawerRef.current = occupied;
      if (occupied && currentText !== null) stop();
    },
    [currentText, stop]
  );

  const speak = useCallback(
    (text: string) => {
      // Mic is live for the shared drawer — do not start read-aloud that would play while hidden.
      if (voiceOwnsDrawerRef.current) return;

      setCurrentText(text);

      const audio = audioRef.current;

      if (audio) {
        audio.pause(); // stop whatever's playing — synchronous, fine
        prime(); // bless the element while still in gesture stack
      }

      // A failed request leaves status "error" (set by the stream) so the bar can say so; the
      // user dismisses it, or taps Read aloud again to retry. Stopping here would clear it
      // before anyone saw it.
      void streamAudio({ text }).catch(() => {});
    },
    [streamAudio, prime]
  );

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

  const internalValue = useMemo(
    () => ({ reportVoiceDrawerOccupancy }),
    [reportVoiceDrawerOccupancy]
  );

  return (
    <TTSContext.Provider value={value}>
      <TTSInternalContext.Provider value={internalValue}>{children}</TTSInternalContext.Provider>
    </TTSContext.Provider>
  );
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
  const internal = useContext(TTSInternalContext);
  const voice = useVoiceSessionOptional();
  const [mounted, setMounted] = useState(false);
  const [coreInputPresent, setCoreInputPresent] = useState(false);

  useEffect(() => setMounted(true), []);

  const voiceOwnsDrawer = voiceOccupiesMediaDrawer(voice);

  // Bridge occupancy into TTSProvider (provider sits above VoiceSessionProvider in the shell).
  useLayoutEffect(() => {
    internal?.reportVoiceDrawerOccupancy(voiceOwnsDrawer);

    return () => {
      internal?.reportVoiceDrawerOccupancy(false);
    };
  }, [internal, voiceOwnsDrawer]);

  // Absolute pageBottom fallback must not cover an absolute/fixed CoreInput while the drawer
  // claim is still catching up (or if the slot remounts). Prefer waiting for the dock claim.
  useLayoutEffect(() => {
    if (typeof document === "undefined") return;
    setCoreInputPresent(Boolean(document.querySelector("[data-core-input-root]")));
  }, [dockContainer, currentText, status]);

  const showPlayer = currentText !== null || status !== "ready";
  // Live voice owns the shared drawer; never stack two players. Mic consent stays independent.
  const showChrome = showPlayer && !voiceOwnsDrawer;
  const useComposerDrawer = Boolean(dockContainer);
  // When CoreInput is on the page but has not claimed yet, skip pageBottom overlay so the
  // absolute dock cannot sit on top of the composer (z-200 vs CoreInput z-40).
  const showPageBottomFallback = showChrome && !useComposerDrawer && !coreInputPresent;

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
      attached={useComposerDrawer}
      audioRef={audioRef}
      deferPlaybackToUserGesture={deferPlaybackToUserGesture}
      status={status}
      onPause={pause}
      onPlay={play}
      onStop={stop}
    />
  );

  // Only the controls move. Preserve the audio element, playback position and listeners
  // when the composer is hidden, mounted, or moved between panels.
  return (
    <>
      {audio}
      {mounted && dockContainer ? (
        createPortal(
          <TTSDockLayout
            preempted={voiceOwnsDrawer}
            show={showChrome}
            variant="composerDrawer"
            audio={null}
            controls={controls}
          />,
          dockContainer
        )
      ) : (
        <TTSDockLayout
          preempted={voiceOwnsDrawer}
          show={showPageBottomFallback}
          variant="pageBottom"
          audio={null}
          controls={controls}
        />
      )}
    </>
  );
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
