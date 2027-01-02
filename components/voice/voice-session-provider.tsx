"use client";

import { JEV_STAGE_CHANGED_EVENT } from "@/lib/jev-stage/approval-schema";

import type { StageTurnSettings } from "@/lib/stage/schema";
import type { SpeakModalities } from "@/lib/schemas/speak-modalities";
import type { SpeakRealtimeVoice } from "@/lib/schemas/speak-realtime-voice";
import type { SpeakScreenSurface } from "@/lib/schemas/speak-screen-context";
import type { SpeakSubagentSeed } from "@/lib/schemas/speak-subagent-context";
import type { SpeakToolClientEffect } from "@/lib/speak/types";
import type { VoiceTransportFactory } from "@/lib/speak/transport/voice-transport";
import type { VoiceVisualState } from "@/lib/speak/voice-visual-state";
import type { LiveVoicePhase, RealtimeTranscriptEntry } from "@/hooks/use-realtime-voice";
import type { VoiceScreenContextSnapshot } from "@/lib/speak/screen-context-delivery";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { VoiceLiveBarHost } from "./voice-live-bar-host";

import { STAGE_VIEW_EVENT } from "@/lib/stage/view-schema";
import { usePersonaSessionOptional } from "@/components/personas/persona-session-provider";
import { useRealtimeVoice, type PersonaVoiceTurn } from "@/hooks/use-realtime-voice";
import { DEFAULT_COMPOSER_MEMORIES } from "@/lib/chat/composer-tool-defaults";
import { DEFAULT_SPEAK_MODALITIES } from "@/lib/schemas/speak-modalities";
import { screenSurfaceKey } from "@/lib/schemas/speak-screen-context";
import { applyVoiceEffects, EMPTY_VOICE_VISUAL_STATE } from "@/lib/speak/voice-visual-state";

export type VoiceCaption = {
  role: "user" | "assistant" | "system";
  text: string;
  interim?: boolean;
};

export type VoiceConnectOptions = {
  continuity?: import("@/lib/continuity/schema").ContinuitySelection;
  stage?: boolean;
  stageSettings?: StageTurnSettings;
  voice?: SpeakRealtimeVoice;
  subagentSeed?: SpeakSubagentSeed;
};

export type VoiceSessionValue = {
  stage: boolean;
  jevStage?: boolean;
  phase: LiveVoicePhase;
  connected: boolean;
  connecting: boolean;
  /**
   * The call ended itself after a quiet stretch. Nothing is connected and the mic is released,
   * but the bar stays up so `resume` is one tap away. See `lib/speak/voice-idle.ts`.
   */
  paused: boolean;
  background?: ReturnType<typeof useRealtimeVoice>["background"];
  /** Mute belongs to the call, so it follows the user across pages. */
  muted: boolean;
  setMuted: (muted: boolean) => void;
  error: string | null;
  sessionId: string | null;
  threadId: string | null;
  resumedThread: { threadId: string; title: string | null } | null;
  budget: ReturnType<typeof useRealtimeVoice>["budget"];
  transcript: RealtimeTranscriptEntry[];
  caption: VoiceCaption;
  /** Persona calls only: what happened to the latest utterance (heard, answered, held). */
  personaTurn: PersonaVoiceTurn | null;
  /** Epoch ms the conversation began, across reloads. `null` when idle. */
  startedAt: number | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  visual: VoiceVisualState;
  /** What the model was last told about the screen. Read by the dev "Sees:" chip. */
  screenContext: VoiceScreenContextSnapshot | null;

  modalities: SpeakModalities;
  setModalities: (next: SpeakModalities) => void;
  memoryEnabled: boolean;
  setMemoryEnabled: (next: boolean) => void;

  connect: (options?: VoiceConnectOptions) => void;
  startNew: (options?: VoiceConnectOptions) => void;
  /** Continue a paused call on the thread it was writing to. */
  resume: () => void;
  /**
   * Ends any live call, then mints a **new** Realtime session for a subagent
   * (fresh thread, seeded goal/progress, distinct voice id).
   */
  speakToSubagent: (seed: SpeakSubagentSeed) => Promise<void>;
  disconnect: (waitForServer?: true) => void | Promise<void>;
  resetSession: () => void;
  sendSubagentProgress: ReturnType<typeof useRealtimeVoice>["sendSubagentProgress"];
  sendSubagentMilestone: ReturnType<typeof useRealtimeVoice>["sendSubagentMilestone"];
  sendTextEvent: (text: string) => boolean;

  /**
   * Declare what the user is looking at. `null` clears it. Called by `useVoiceScreenContext`,
   * not directly.
   */
  setScreenSurface: (surface: SpeakScreenSurface | null) => void;
  /** Where the live bar renders. CoreInput claims this so the bar reads as its drawer. */
  setBarContainer: (el: HTMLElement | null) => void;
  /** The page-area anchor used when no composer has claimed the bar. */
  setBarPageAnchor: (el: HTMLElement | null) => void;
  /**
   * When true, {@link VoiceLiveBarHost} stays dark — Arcadia multitask owns the in-card
   * FluidGlass Speak bar instead of the global drawer.
   */
  suppressHostBar: boolean;
  setSuppressHostBar: (next: boolean) => void;
};

/**
 * Exported so the CoreInput lab can supply a stubbed session and render the real live bar
 * without opening a call. Production code reads it through `useVoiceSession`.
 */
export const VoiceSessionContext = createContext<VoiceSessionValue | null>(null);

/**
 * Owns the Realtime session for the entire app.
 *
 * ## Why this is mounted in the root layout
 *
 * The peer connection, the mic `MediaStream`, and the `<audio>` sink are all tied to the React
 * tree that created them. Held in a page, they die on every route change. Held here, they
 * survive every client-side navigation in Organic LLM, because the App Router preserves the root
 * layout across them. That is the whole mechanism — no relay, no worker, no polling.
 *
 * A hard reload is the one thing it cannot survive; `resumeIfActive` covers that case by
 * rejoining the server-side session record.
 */
export function VoiceSessionProvider({
  children,
  transportFactory,
  idlePauseMs,
}: {
  children: ReactNode;
  /** Passed to `useRealtimeVoice` — the relay swap point, and how tests stand in for WebRTC. */
  transportFactory?: VoiceTransportFactory;
  /** Passed to `useRealtimeVoice`; production leaves it at `SPEAK_IDLE_PAUSE_MS`. */
  idlePauseMs?: number;
}) {
  const [modalities, setModalities] = useState<SpeakModalities>(DEFAULT_SPEAK_MODALITIES);
  const [memoryEnabled, setMemoryEnabled] = useState(DEFAULT_COMPOSER_MEMORIES);
  const [caption, setCaption] = useState<VoiceCaption>({ role: "system", text: "" });
  const [visual, setVisual] = useState<VoiceVisualState>(EMPTY_VOICE_VISUAL_STATE);
  const [barContainer, setBarContainer] = useState<HTMLElement | null>(null);
  const [barPageAnchor, setBarPageAnchor] = useState<HTMLElement | null>(null);
  const [suppressHostBar, setSuppressHostBar] = useState(false);
  const [surface, setSurfaceState] = useState<SpeakScreenSurface | null>(null);

  const handleEffects = useCallback((effects: SpeakToolClientEffect[]) => {
    for (const effect of effects) {
      if (effect.type === "stage_view") {
        window.dispatchEvent(new CustomEvent(STAGE_VIEW_EVENT, { detail: effect.command }));
      }
      if (effect.type === "jev_stage_changed") window.dispatchEvent(new Event(JEV_STAGE_CHANGED_EVENT));
    }
    setVisual((prev) => applyVoiceEffects(prev, effects));
  }, []);

  const persona = usePersonaSessionOptional();
  const voice = useRealtimeVoice({
    modalities,
    memoryEnabled,
    transportFactory,
    idlePauseMs,
    personaSessionId: persona?.session?.id ?? null,
    personaRevision: persona?.revision ?? null,
    onCaptionChange: setCaption,
    onClientEffects: handleEffects,
  });

  const { connected, resumeIfActive, sendScreenContext } = voice;

  // A call that outlived its page. Guarded by a ref because StrictMode mounts effects twice in
  // development and a double resume would mint two calls against one session slot.
  const resumeAttemptedRef = useRef(false);

  useEffect(() => {
    if (resumeAttemptedRef.current) return;
    resumeAttemptedRef.current = true;

    void resumeIfActive();
  }, [resumeIfActive]);

  // Push ambient context whenever the surface or the connection changes. Connecting mid-read
  // matters as much as navigating mid-call: both should leave the model knowing what is open.
  const surfaceKey = surface ? screenSurfaceKey(surface) : null;

  useEffect(() => {
    if (!connected) return;

    void sendScreenContext(surface ?? { kind: "none" });
    // `surfaceKey` is the stable identity; `surface` itself is a fresh object every render.
  }, [connected, surfaceKey, sendScreenContext]);

  const setScreenSurface = useCallback((next: SpeakScreenSurface | null) => {
    setSurfaceState((prev) => {
      const prevKey = prev ? screenSurfaceKey(prev) : null;
      const nextKey = next ? screenSurfaceKey(next) : null;

      return prevKey === nextKey ? prev : next;
    });
  }, []);

  const connect = useCallback(
    (options?: VoiceConnectOptions) => void voice.connect(options),
    [voice]
  );
  const startNew = useCallback(
    (options?: VoiceConnectOptions) => void voice.connect({ threadPolicy: "new", ...options }),
    [voice]
  );
  const resume = useCallback(() => void voice.resume(), [voice]);
  const handoff = useRef(0);
  const disconnect = useCallback(
    (waitForServer?: true) => {
      handoff.current++;
      if (waitForServer === true) return voice.disconnect(true);
      void voice.disconnect();
    },
    [voice]
  );

  const speakToSubagent = useCallback(
    async (seed: SpeakSubagentSeed) => {
      const attempt = ++handoff.current;

      if (voice.connected || voice.connecting || voice.paused) {
        await voice.disconnect();
        // A later choice or End while disconnect was pending cancels this microphone start.
        if (attempt !== handoff.current) return;
      }

      setVisual(EMPTY_VOICE_VISUAL_STATE);
      setCaption({
        role: "system",
        text: `Connecting to ${seed.name}…`,
      });

      await voice.connect({
        threadPolicy: "new",
        voice: seed.voice,
        subagentSeed: seed,
      });
    },
    [voice]
  );

  const resetSession = useCallback(() => {
    handoff.current++;
    void voice.resetSession();
    setVisual(EMPTY_VOICE_VISUAL_STATE);
  }, [voice]);

  const value = useMemo<VoiceSessionValue>(
    () => ({
      stage: voice.stage,
      jevStage: voice.jevStage,
      phase: voice.phase,
      connected: voice.connected,
      connecting: voice.connecting,
      paused: voice.paused,
      background: voice.background,
      muted: voice.muted,
      setMuted: voice.setMuted,
      error: voice.error,
      sessionId: voice.sessionId,
      threadId: voice.threadId,
      resumedThread: voice.resumedThread,
      budget: voice.budget,
      transcript: voice.transcript,
      caption,
      personaTurn: voice.personaTurn,
      startedAt: voice.startedAt,
      localStream: voice.localStream,
      remoteStream: voice.remoteStream,
      visual,
      screenContext: voice.screenContext,
      modalities,
      setModalities,
      memoryEnabled,
      setMemoryEnabled,
      connect,
      startNew,
      resume,
      speakToSubagent,
      disconnect,
      resetSession,
      sendSubagentProgress: voice.sendSubagentProgress,
      sendSubagentMilestone: voice.sendSubagentMilestone,
      sendTextEvent: voice.sendTextEvent,
      setScreenSurface,
      setBarContainer,
      setBarPageAnchor,
      suppressHostBar,
      setSuppressHostBar,
    }),
    [
      voice.stage,
      voice.jevStage,
      voice.phase,
      voice.connected,
      voice.connecting,
      voice.paused,
      voice.background,
      voice.muted,
      voice.setMuted,
      voice.error,
      voice.sessionId,
      voice.threadId,
      voice.resumedThread,
      voice.budget,
      voice.transcript,
      voice.startedAt,
      voice.personaTurn,
      voice.localStream,
      voice.remoteStream,
      voice.screenContext,
      voice.sendSubagentProgress,
      voice.sendSubagentMilestone,
      voice.sendTextEvent,
      caption,
      visual,
      modalities,
      memoryEnabled,
      connect,
      startNew,
      resume,
      speakToSubagent,
      disconnect,
      resetSession,
      setScreenSurface,
      suppressHostBar,
    ]
  );

  return (
    <VoiceSessionContext.Provider value={value}>
      {children}
      {/*
        The single audio sink for the whole app. It must be rendered here and never inside a
        page: re-parenting a playing `<audio>` element restarts it, and unmounting it silences
        a live call.
      */}
      <audio ref={voice.setAudioElement} autoPlay className="hidden">
        <track kind="captions" />
      </audio>
      {suppressHostBar ? null : (
        <VoiceLiveBarHost container={barContainer} pageAnchor={barPageAnchor} />
      )}
    </VoiceSessionContext.Provider>
  );
}

export function useVoiceSession(): VoiceSessionValue {
  const context = useContext(VoiceSessionContext);

  if (!context) {
    throw new Error("useVoiceSession must be used within a VoiceSessionProvider");
  }

  return context;
}

/** Non-throwing variant for components that render both inside and outside the provider. */
export function useVoiceSessionOptional(): VoiceSessionValue | null {
  return useContext(VoiceSessionContext);
}
