"use client";

import type { StageTurnSettings } from "@/lib/stage/schema";
import { JEV_STAGE_REPLY_EVENT } from "@/lib/jev-stage/approval-schema";
import type { SpeakModalities } from "@/lib/schemas/speak-modalities";
import type { SpeakRealtimeVoice } from "@/lib/schemas/speak-realtime-voice";
import type { SpeakSubagentSeed } from "@/lib/schemas/speak-subagent-context";
import type { SpeakThreadPolicy } from "@/lib/schemas/speak-thread";
import type { SpeakBudgetSnapshot } from "@/lib/speak/types";
import type { SpeakToolClientEffect } from "@/lib/speak/types";
import type { VoiceTransport, VoiceTransportFactory } from "@/lib/speak/transport/voice-transport";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DEFAULT_COMPOSER_MEMORIES } from "@/lib/chat/composer-tool-defaults";
import { DEFAULT_SPEAK_MODALITIES } from "@/lib/schemas/speak-modalities";
import { DEFAULT_SPEAK_THREAD_POLICY } from "@/lib/schemas/speak-thread";
import { reportSpeakBackgroundTiming } from "@/lib/perf/report";
import { backgroundToolMetric } from "@/lib/speak/background-metrics";
import {
  createBackgroundListener,
  type BackgroundControl,
  type BackgroundState,
} from "@/lib/speak/background-listening";
import { readMicIntent, recordMicIntent } from "@/lib/speak/mic-intent";
import { isAmbientClientEvent } from "@/lib/speak/ambient-item";
import {
  classifyRealtimeEvent,
  emptyRealtimeUsage,
  sumRealtimeUsage,
  type RealtimeUsage,
} from "@/lib/speak/realtime-events";
import {
  ACTIVE_RESPONSE_ERROR_CODE,
  createResponseGate,
  TOOL_CALL_FAILED_RESULT,
} from "@/lib/speak/response-gate";
import { buildSubagentMilestoneItem } from "@/lib/speak/subagent-milestone-item";
import { buildSubagentProgressItem } from "@/lib/speak/subagent-progress-item";
import {
  createScreenContextDelivery,
  type VoiceScreenContextSnapshot,
} from "@/lib/speak/screen-context-delivery";
import {
  createWebRtcVoiceTransport,
  isRetryableConnectError,
  RealtimeConnectError,
} from "@/lib/speak/transport/voice-transport";
import { createPersonaTurnController } from "@/lib/speak/persona-turn-controller";
import {
  createVoiceIdleTimer,
  PERSONA_IDLE_PAUSE_MS,
  SPEAK_IDLE_PAUSE_MS,
} from "@/lib/speak/voice-idle";
import { createVoiceTime, type VoiceStopReason } from "@/lib/speak/voice-time";
import { SPEAK_TURN_BATCH_MAX, type SpeakVoiceTurn } from "@/lib/speak/voice-turns";
import {
  formatSpeakSessionTools,
  formatSpeakToolTrace,
  type SpeakToolTrace,
} from "@/lib/speak/tool-trace";

export type LiveVoicePhase = "idle" | "listening" | "thinking" | "speaking";

export type RealtimeTranscriptEntry = {
  id: string;
  role: "user" | "assistant" | "system";
  text: string;
  interim?: boolean;
};

/**
 * What the voice persona did with the latest utterance. `heard` is the instant receipt when the
 * user stops speaking; `deciding` while the gate runs; then `responding` or `held`.
 */
export type PersonaVoiceTurn = {
  state: "listening" | "heard" | "deciding" | "responding" | "held";
  label: string;
  /** Changes on every receipt, so the UI can pulse even when the label repeats. */
  at: number;
};

export type ResumedThreadInfo = {
  threadId: string;
  title: string | null;
};

/**
 * Completed turns post to `/transcript` a beat after the assistant finishes, so an exchange
 * lands as a pair. The delay also covers the user's transcription, which Realtime finalises
 * asynchronously and often after the reply has begun. Heartbeat and teardown flush the rest.
 */
const TURN_FLUSH_DEBOUNCE_MS = 2_500;

/**
 * One silent retry when OpenAI 5xxs the SDP exchange. The retry mints a fresh secret that
 * settles the failed session and drops the thread context from the instructions, trading
 * recall for a call that connects. More than one retry would leave the user in dead air.
 */
const CONNECT_RETRY_LIMIT = 1;
const CONNECT_RETRY_DELAY_MS = 600;

type ConnectFailure = { status: number; detail: string };

/** The schemas on `/session` and `/end` cap `detail` at 500 characters. */
function connectFailureOf(error: RealtimeConnectError): ConnectFailure {
  return { status: error.status, detail: error.detail.slice(0, 500) };
}

type SessionMintResponse = {
  stage?: boolean;
  stageSettings?: StageTurnSettings;
  clientSecret: string;
  /** Present only when the call speaks as a unified persona. */
  baseInstructions?: string;
  sessionId: string;
  model: string;
  threadId: string | null;
  resumed?: boolean;
  threadTitle?: string | null;
  modalities: SpeakModalities;
  memoryEnabled?: boolean;
  /** Tools the model was given; shown as the call's first transcript line. */
  toolNames?: string[];
  budget?: SpeakBudgetSnapshot;
  /** True when this call continues a session interrupted by a page reload. */
  continued?: boolean;
  /** Continuity anchor for the elapsed clock; survives reloads. */
  startedAt?: number;
  /** Only Stage calls lack a Speak thread id and need their own clock scope. */
  stageTimeKey?: string;
  lastTurnAt?: number;
  error?: string;
};

/** `GET /api/ai/speak/realtime/active` — a call that outlived the page that started it. */
type ActiveSessionResponse = {
  session: {
    sessionId: string;
    threadId: string | null;
    modalities: SpeakModalities;
    memoryEnabled: boolean;
    startedAt: number;
    expiresAt: number;
  } | null;
};

type HeartbeatResponse = {
  ok?: boolean;
  shouldClose?: boolean;
  error?: string;
  budget?: SpeakBudgetSnapshot;
  session?: { minutesUsed: number; costUsd: number };
};

type ToolResponse = {
  ok?: boolean;
  shouldClose?: boolean;
  error?: string;
  callId?: string | null;
  issues?: string[];
  modelResult?: Record<string, unknown>;
  clientEffects?: SpeakToolClientEffect[];
};

function phaseFromEvents(args: {
  connected: boolean;
  userSpeaking: boolean;
  assistantSpeaking: boolean;
}): LiveVoicePhase {
  if (!args.connected) return "idle";
  if (args.assistantSpeaking) return "speaking";
  if (args.userSpeaking) return "listening";

  return "idle";
}

export function useRealtimeVoice({
  modalities = DEFAULT_SPEAK_MODALITIES,
  memoryEnabled = DEFAULT_COMPOSER_MEMORIES,
  threadPolicy = DEFAULT_SPEAK_THREAD_POLICY,
  onPhaseChange,
  onCaptionChange,
  onClientEffects,
  onBudgetChange,
  transportFactory = createWebRtcVoiceTransport,
  idlePauseMs = SPEAK_IDLE_PAUSE_MS,
  personaSessionId = null,
  personaRevision = null,
}: {
  /**
   * Unified persona session to speak as. Read at mint: the gate is on for the whole call.
   * `personaRevision` changing mid-call refreshes the persona block in the instructions.
   */
  personaSessionId?: string | null;
  personaRevision?: string | null;
  modalities?: SpeakModalities;
  /** Sent at mint; enables `search_memories` and transcript ingest for the session. */
  memoryEnabled?: boolean;
  /** Default for `connect()`; `startNew()` overrides it with `"new"`. */
  threadPolicy?: SpeakThreadPolicy;
  /** Swap point for a server-side relay; see `lib/speak/transport/voice-transport.ts`. */
  transportFactory?: VoiceTransportFactory;
  /** Quiet stretch before the call pauses itself. Read once, at mount; tests shorten it. */
  idlePauseMs?: number;
  onPhaseChange?: (phase: LiveVoicePhase) => void;
  onCaptionChange?: (caption: {
    role: "user" | "assistant" | "system";
    text: string;
    interim?: boolean;
  }) => void;
  onClientEffects?: (effects: SpeakToolClientEffect[]) => void;
  onBudgetChange?: (budget: SpeakBudgetSnapshot | null) => void;
} = {}) {
  const [phase, setPhase] = useState<LiveVoicePhase>("idle");
  const [connected, setConnected] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState(false);
  const stageRef = useRef(false);
  const [jevStage, setJevStage] = useState(false);
  const jevUtterance = useRef<{ text: string; id: string } | null>(null);
  const stageSettingsRef = useRef<StageTurnSettings | undefined>(undefined);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [budget, setBudget] = useState<SpeakBudgetSnapshot | null>(null);
  const [transcript, setTranscript] = useState<RealtimeTranscriptEntry[]>([]);
  const [resumedThread, setResumedThread] = useState<ResumedThreadInfo | null>(null);
  /**
   * The idle timer ended the call. The bar stays up offering `resume`; nothing is connected, the
   * mic is released and the server session is settled.
   */
  const [paused, setPaused] = useState(false);
  const [backgroundState, setBackgroundState] = useState<BackgroundState>("off");
  const [muted, setMuted] = useState(false);
  const listenerRef = useRef<ReturnType<typeof createBackgroundListener> | null>(null);
  /**
   * Epoch ms the user started talking, carried across reloads by the server. The live bar's
   * elapsed clock reads this, so a refresh mid-call does not restart the timer at zero.
   */
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [screenContext, setScreenContext] = useState<VoiceScreenContextSnapshot | null>(null);
  /** Mic and model audio, for the waveform's analyser taps. */
  const [streams, setStreams] = useState<{ local: MediaStream | null; remote: MediaStream | null }>(
    { local: null, remote: null }
  );

  const transportRef = useRef<VoiceTransport | null>(null);
  const transportFactoryRef = useRef(transportFactory);
  const audioElRef = useRef<HTMLAudioElement | null>(null);
  const sessionIdRef = useRef<string | null>(null);
  const heartbeatTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const userSpeakingRef = useRef(false);
  const assistantSpeakingRef = useRef(false);
  const connectedRef = useRef(false);
  /** React state cannot lock two starts in the same render or an older auto-resume closure. */
  const connectingRef = useRef(false);
  /** Ending or starting a call invalidates pending permission, mint, and retry continuations. */
  const connectionGenerationRef = useRef(0);
  const modalitiesRef = useRef(modalities);
  const memoryEnabledRef = useRef(memoryEnabled);
  const threadPolicyRef = useRef(threadPolicy);
  const personaSessionIdRef = useRef(personaSessionId);
  /** The persona this call was minted with; `null` when the gate is off. */
  const callPersonaRef = useRef<string | null>(null);
  const baseInstructionsRef = useRef("");
  const [personaTurn, setPersonaTurn] = useState<PersonaVoiceTurn | null>(null);
  /** Usage from `response.done`, accumulated until the next heartbeat carries it. */
  const pendingUsageRef = useRef<RealtimeUsage | null>(null);
  /** Completed turns not yet posted to `/transcript`. */
  const turnBufferRef = useRef<SpeakVoiceTurn[]>([]);
  /** When the current utterances began — transcripts arrive later and out of order. */
  const userSpeechStartedAtRef = useRef<number | null>(null);
  const assistantStartedAtRef = useRef<number | null>(null);
  const threadIdRef = useRef<string | null>(null);
  /** Thread a paused call was writing to, so `resume` lands on it rather than the latest. */
  const pausedThreadIdRef = useRef<string | null>(null);
  /** A call found after a reload that may not rejoin by itself; it still holds the only slot. */
  const heldSessionRef = useRef<string | null>(null);
  const pauseForIdleRef = useRef<() => void>(() => undefined);
  /** What the user is looking at, delivered to the call; see `lib/speak/screen-context-delivery.ts`. */
  const [screenDelivery] = useState(() =>
    createScreenContextDelivery({
      channel: () => ({
        sessionId: sessionIdRef.current,
        transport: transportRef.current,
        connected: connectedRef.current,
      }),
      onSnapshot: setScreenContext,
    })
  );
  /** Every `response.create` goes through this; see `lib/speak/response-gate.ts`. */
  const [responseGate] = useState(() =>
    createResponseGate({ current: () => (connectedRef.current ? transportRef.current : null) })
  );
  const [voiceTime] = useState(createVoiceTime);
  /** See `lib/speak/voice-idle.ts` for what counts as quiet. */
  const [idleTimer] = useState(() =>
    createVoiceIdleTimer({
      timeoutMs: () => (callPersonaRef.current ? PERSONA_IDLE_PAUSE_MS : idlePauseMs),
      onIdle: () => pauseForIdleRef.current(),
    })
  );
  const markPersonaTurn = useCallback((state: PersonaVoiceTurn["state"], label: string) => {
    setPersonaTurn({ state, label, at: Date.now() });
  }, []);
  /** Respond-or-hold for persona calls; see `lib/speak/persona-turn-controller.ts`. */
  const [personaTurns] = useState(() =>
    createPersonaTurnController({
      async decide(text, signal) {
        const sid = sessionIdRef.current;
        const persona = callPersonaRef.current;

        if (!sid || !persona) return { respond: true, kind: "question", label: "Heard" };

        const res = await fetch("/api/ai/speak/realtime/turn", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.any([signal, AbortSignal.timeout(6_000)]),
          body: JSON.stringify({
            sessionId: sid,
            personaSessionId: persona,
            text: text.slice(0, 8_000),
          }),
        });

        if (!res.ok) throw new Error("Voice gate unavailable");
        const data = (await res.json()) as { respond?: unknown; kind?: unknown; label?: unknown };

        if (typeof data.respond !== "boolean") throw new Error("Invalid voice gate response");

        return {
          respond: data.respond,
          kind: typeof data.kind === "string" ? data.kind : "question",
          label: typeof data.label === "string" ? data.label : "Heard",
        };
      },
      respond: () => {
        const transport = transportRef.current;

        return Boolean(
          connectedRef.current && callPersonaRef.current && transport && responseGate.request(transport)
        );
      },
      onDecision: (decision) =>
        setPersonaTurn({
          state: decision.respond ? "responding" : "held",
          label: decision.label,
          at: Date.now(),
        }),
      onPending: (pending) => {
        if (pending) {
          idleTimer.begin("tool:persona-gate");
          setPersonaTurn((prev) => ({
            state: "deciding",
            label: prev?.label ?? "Heard",
            at: prev?.at ?? Date.now(),
          }));
        } else {
          idleTimer.end("tool:persona-gate");
        }
      },
    })
  );

  modalitiesRef.current = modalities;
  memoryEnabledRef.current = memoryEnabled;
  threadPolicyRef.current = threadPolicy;
  personaSessionIdRef.current = personaSessionId;
  transportFactoryRef.current = transportFactory;

  const setPhaseSafe = useCallback(
    (next: LiveVoicePhase) => {
      setPhase(next);
      onPhaseChange?.(next);
    },
    [onPhaseChange]
  );

  const syncPhase = useCallback(() => {
    setPhaseSafe(
      phaseFromEvents({
        connected: connectedRef.current,
        userSpeaking: userSpeakingRef.current,
        assistantSpeaking: assistantSpeakingRef.current,
      })
    );
  }, [setPhaseSafe]);

  const applyBudget = useCallback(
    (next: SpeakBudgetSnapshot | null | undefined) => {
      if (!next) return;
      setBudget(next);
      onBudgetChange?.(next);
    },
    [onBudgetChange]
  );

  const stopHeartbeat = useCallback(() => {
    if (heartbeatTimerRef.current) {
      clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
  }, []);

  const flushTurns = useCallback(async (opts?: { final?: boolean }) => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }

    const sid = sessionIdRef.current;
    const batch = turnBufferRef.current.splice(0, SPEAK_TURN_BATCH_MAX);

    if (!sid || batch.length === 0 || stageRef.current) return;

    const final = opts?.final === true;

    try {
      const res = await fetch("/api/ai/speak/realtime/transcript", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: sid, turns: batch, final }),
        // Lets the last flush outlive a closing tab; browsers cap keepalive bodies at 64 KB.
        keepalive: final,
      });

      // 4xx means the session or thread is gone; retrying would not help.
      if (sessionIdRef.current === sid && !res.ok && res.status >= 500) {
        turnBufferRef.current.unshift(...batch);
      }
    } catch {
      // A late retry must never put the previous call's turns in a new conversation.
      if (sessionIdRef.current === sid) turnBufferRef.current.unshift(...batch);
    }
  }, []);

  const scheduleFlush = useCallback(() => {
    if (flushTimerRef.current) clearTimeout(flushTimerRef.current);

    flushTimerRef.current = setTimeout(() => {
      flushTimerRef.current = null;
      void flushTurns();
    }, TURN_FLUSH_DEBOUNCE_MS);
  }, [flushTurns]);

  const teardown = useCallback(
    async (opts?: {
      notifyServer?: boolean;
      connectFailure?: ConnectFailure;
      waitForServer?: boolean;
      stopReason?: VoiceStopReason;
    }) => {
      connectionGenerationRef.current++;
      listenerRef.current?.close();
      listenerRef.current = null;
      setBackgroundState("off");
      setMuted(false);
      connectingRef.current = false;
      stopHeartbeat();
      personaTurns.reset();
      responseGate.reset();
      voiceTime.stop(opts?.stopReason ?? "stop");
      callPersonaRef.current = null;
      setPersonaTurn(null);
      idleTimer.stop();

      const sid = sessionIdRef.current;

      // Before `/end` and before the session id is cleared; the fetch is issued synchronously.
      if (sid) {
        void flushTurns({ final: true });
      }

      let settlement: Promise<Response | undefined> | undefined;

      if (opts?.notifyServer !== false && sid) {
        const usage = pendingUsageRef.current ?? emptyRealtimeUsage();

        pendingUsageRef.current = null;
        settlement = fetch("/api/ai/speak/realtime/end", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: sid, usage, connectFailure: opts?.connectFailure }),
          keepalive: true,
          signal: opts?.waitForServer ? AbortSignal.timeout(5000) : undefined,
        }).catch(() => undefined);
      }

      transportRef.current?.close();
      transportRef.current = null;

      if (audioElRef.current) {
        audioElRef.current.srcObject = null;
      }

      sessionIdRef.current = null;
      setSessionId(null);
      setStartedAt(null);
      setStreams({ local: null, remote: null });
      connectedRef.current = false;
      setConnected(false);
      setConnecting(false);
      userSpeakingRef.current = false;
      assistantSpeakingRef.current = false;
      userSpeechStartedAtRef.current = null;
      assistantStartedAtRef.current = null;
      screenDelivery.reset();
      setPhaseSafe("idle");
      if (opts?.waitForServer) await settlement;
    },
    [flushTurns, idleTimer, personaTurns, responseGate, screenDelivery, setPhaseSafe, stopHeartbeat, voiceTime]
  );

  const sendHeartbeat = useCallback(async () => {
    const sid = sessionIdRef.current;

    if (!sid) return;

    void flushTurns();

    const usage = pendingUsageRef.current;

    pendingUsageRef.current = null;

    try {
      const res = await fetch("/api/ai/speak/realtime/heartbeat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // A quiet interval has zero usage; omitting it invokes the server's fallback estimate.
        body: JSON.stringify({ sessionId: sid, usage: usage ?? emptyRealtimeUsage() }),
      });
      const data = (await res.json()) as HeartbeatResponse;

      if (sessionIdRef.current !== sid) return;

      applyBudget(data.budget);

      if (!res.ok || data.shouldClose) {
        setError(data.error ?? "Speak Realtime budget exceeded");
        onCaptionChange?.({
          role: "system",
          text: data.error ?? "Session ended — budget limit reached.",
        });
        await teardown({ notifyServer: false });
      }
    } catch {
      // Transient: carry the unbilled usage into the next tick rather than dropping it.
      if (sessionIdRef.current === sid) {
        pendingUsageRef.current = sumRealtimeUsage(usage, pendingUsageRef.current);
      }
    }
  }, [applyBudget, flushTurns, onCaptionChange, teardown]);

  const startHeartbeat = useCallback(() => {
    stopHeartbeat();
    heartbeatTimerRef.current = setInterval(() => {
      void sendHeartbeat();
    }, 30_000);
  }, [sendHeartbeat, stopHeartbeat]);

  const pauseBackground = useCallback(() => {
    pausedThreadIdRef.current = threadIdRef.current;
    setPaused(true);
    setError("Background listening stopped. Resume to use the live microphone.");
    void teardown({ notifyServer: true });
  }, [teardown]);

  const setMicrophoneMuted = useCallback(
    (value: boolean) => {
      const mic = transportRef.current?.localStream?.getAudioTracks()[0];

      if (!mic) return;
      if (startedAt !== null) {
        recordMicIntent(startedAt, value || listenerRef.current ? "held" : "live");
      }
      if (listenerRef.current) {
        listenerRef.current.setMuted(value);
        if (value) idleTimer.end("background-mode");
        else idleTimer.begin("background-mode");
      } else {
        mic.enabled = !value;
      }
      setMuted(value);
    },
    [idleTimer, startedAt]
  );

  const toggleBackground = useCallback(async () => {
    const transport = transportRef.current;
    const current = listenerRef.current;

    if (
      !transport?.replaceMicrophoneTrack ||
      !transport.localStream?.getAudioTracks()[0] ||
      startedAt === null ||
      current?.switching ||
      !connectedRef.current
    )
      return;
    if (current) {
      if ((await current.restore()) && listenerRef.current === current) {
        listenerRef.current = null;
        idleTimer.end("background-mode");
        setBackgroundState("off");
      }

      return;
    }

    const listener = createBackgroundListener({
      transport,
      startedAt,
      onState: setBackgroundState,
      onFailure: pauseBackground,
    });

    listenerRef.current = listener;
    idleTimer.begin("background-mode");
    void listener.start();
    // Drop the unfinished live turn and any already queued playback before teaching the phrase.
    if (listenerRef.current !== listener) return;
    try {
      transport.send({ type: "input_audio_buffer.clear" });
      if (idleTimer.isActive("response")) transport.send({ type: "response.cancel" });
      if (idleTimer.isActive("playback")) transport.send({ type: "output_audio_buffer.clear" });
    } catch {
      pauseBackground();

      return;
    }
    responseGate.speechStopped(true);
    idleTimer.end("user-speech");
    userSpeakingRef.current = false;
    syncPhase();
  }, [idleTimer, pauseBackground, responseGate, startedAt, syncPhase]);

  const background = useMemo<BackgroundControl | undefined>(() => {
    if (
      !connected ||
      !transportRef.current?.replaceMicrophoneTrack ||
      !transportRef.current.localStream?.getAudioTracks()[0] ||
      callPersonaRef.current
    )
      return;

    return {
      state: backgroundState,
      toggle: toggleBackground,
      muted,
      setMuted: setMicrophoneMuted,
    };
  }, [backgroundState, connected, muted, setMicrophoneMuted, toggleBackground]);

  // A muted call ends with its page rather than waiting, billed, for a page that must not rejoin it.
  const pauseMuted = useCallback(() => {
    pausedThreadIdRef.current = threadIdRef.current;
    setPaused(true);
    setError(null);
    void teardown({ notifyServer: true });
  }, [teardown]);

  useEffect(() => {
    if (backgroundState === "off" && !muted) return;
    // This document owns the microphone, its mute and the in-memory phrase.
    const onPageHide = backgroundState === "off" ? pauseMuted : pauseBackground;

    window.addEventListener("pagehide", onPageHide);

    return () => window.removeEventListener("pagehide", onPageHide);
  }, [backgroundState, muted, pauseBackground, pauseMuted]);

  const releaseHeldSession = useCallback(async () => {
    const sessionId = heldSessionRef.current;

    if (!sessionId) return;
    heldSessionRef.current = null;
    await fetch("/api/ai/speak/realtime/end", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId }),
      keepalive: true,
    }).catch(() => undefined);
  }, []);

  const handleToolCall = useCallback(
    async (call: { call_id?: string; name?: string; arguments?: string }) => {
      const sid = sessionIdRef.current;

      if (!sid || !call.name || !call.call_id) {
        if (sid) {
          setTranscript((prev) => [
            ...prev,
            {
              id: `tool-dropped-${Date.now()}`,
              role: "system",
              text: `Tool call ${call.name ?? "(unnamed)"} dropped — missing name or call id`,
            },
          ]);
        }

        return;
      }

      // A slow tool is the model working, not silence; see `lib/speak/voice-idle.ts`.
      const activity = `tool:${call.call_id}` as const;
      const callTransport = transportRef.current;
      const jevTurn = stageSettingsRef.current?.jevStage && call.name === "stage_turn";
      const listener = listenerRef.current;
      const forTurn = listener?.turn;
      /** Answer the call on the transport it came from, then ask for the spoken reply. */
      const answer = (output: unknown) => {
        if (
          sid !== sessionIdRef.current ||
          !connectedRef.current ||
          !callTransport ||
          transportRef.current !== callTransport
        ) {
          return;
        }
        callTransport.send({
          type: "conversation.item.create",
          item: { type: "function_call_output", call_id: call.call_id, output: JSON.stringify(output) },
        });
        // In the background, only the turn that made the call may still speak.
        if (listenerRef.current !== listener) return;
        if (listener && !listener.expectToolReply(forTurn!)) return;
        voiceTime.cue();
        responseGate.request(callTransport);
      };
      const started = performance.now();
      const callId = call.call_id;
      // Every call leaves a line in the transcript, so a failed card is visible, not silent.
      const trace = (result: Omit<SpeakToolTrace, "name" | "ms">) => {
        const text = formatSpeakToolTrace({
          name: call.name!,
          ms: performance.now() - started,
          ...result,
        });

        if (text)
          setTranscript((prev) => [...prev, { id: `tool-${callId}`, role: "system", text }]);
      };

      idleTimer.begin(activity);

      try {

        if (jevTurn && !jevUtterance.current) {
          // The function call can arrive just before the input transcript.
          await new Promise((resolve) => setTimeout(resolve, 600));
        }
        const utterance = jevTurn ? jevUtterance.current : null;

        if (sid !== sessionIdRef.current) return;
        const res = await fetch("/api/ai/speak/realtime/tool", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: sid,
            callId: call.call_id,
            name: call.name,
            arguments: call.arguments ?? "{}",
            utterance,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as ToolResponse;

        if (sid !== sessionIdRef.current) return;

        trace({
          ok: res.ok && data.ok === true,
          error: data.error ?? (res.ok ? undefined : `HTTP ${res.status}`),
          issues: data.issues,
        });

        if (data.clientEffects?.length) {
          onClientEffects?.(data.clientEffects);
        }

        if (data.shouldClose) {
          setError(data.error ?? "Budget exceeded");
          await teardown({ notifyServer: false });

          return;
        }

        // As in the throw path: the server may have changed the Stage before it failed.
        if (jevTurn && !res.ok && !data.modelResult) {
          onClientEffects?.([{ type: "jev_stage_changed" }]);
        }
        // A refused request (4xx with only `{ error }`) still gets an answer, or the voice goes silent.
        answer(data.modelResult ?? (res.ok ? { ok: data.ok } : TOOL_CALL_FAILED_RESULT));
      } catch (err) {
        if (sid !== sessionIdRef.current) return;
        trace({ ok: false, error: err instanceof Error ? err.message : "Request failed" });
        setError(err instanceof Error ? err.message : "Tool call failed");
        // The server may have finished the turn before the connection dropped: refetch the Stage.
        if (jevTurn) onClientEffects?.([{ type: "jev_stage_changed" }]);
        answer(TOOL_CALL_FAILED_RESULT);
      } finally {
        if (listener) {
          reportSpeakBackgroundTiming(
            backgroundToolMetric(call.name),
            performance.now() - started
          );
        }
        if (sessionIdRef.current === sid) idleTimer.end(activity);
      }
    },
    [idleTimer, onClientEffects, responseGate, teardown, voiceTime]
  );

  const handleDataEvent = useCallback(
    (raw: string) => {
      let event: Record<string, unknown>;

      try {
        event = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return;
      }

      const ev = classifyRealtimeEvent(event);
      const listener = listenerRef.current;

      switch (ev.kind) {
        case "session_ready":
          // WebRTC connect() finishes SDP negotiation before the data channel opens.
          voiceTime.cue();

          return;
        case "user_speech_started":
          if (listener && !listener.canRespond) return;
          listener?.speechStarted();
          voiceTime.cue();
          responseGate.speechStarted();
          if (callPersonaRef.current) {
            // A reply the persona asked for before this utterance waits on its next decision.
            responseGate.cancelPending();
            personaTurns.speechStarted();
            markPersonaTurn("listening", "Listening");
          }
          idleTimer.begin("user-speech");
          userSpeakingRef.current = true;
          assistantSpeakingRef.current = false;
          userSpeechStartedAtRef.current = Date.now();
          jevUtterance.current = null;
          syncPhase();
          onCaptionChange?.({ role: "system", text: "Listening…", interim: true });

          return;
        case "user_speech_stopped":
          listener?.speechStopped();
          // Persona calls mint `create_response: false`; every other call answers on its own.
          responseGate.speechStopped(!callPersonaRef.current);
          if (callPersonaRef.current) {
            // The instant receipt: the user hears nothing back for a held turn, so they see it.
            personaTurns.speechStopped();
            markPersonaTurn("heard", "Heard");
          }
          idleTimer.end("user-speech");
          userSpeakingRef.current = false;
          syncPhase();

          return;
        case "assistant_started":
          responseGate.started();
          // A live turn already queued on the server may race the local mode switch.
          if (listener && !listener.canRespond) {
            if (event.type === "response.created")
              transportRef.current?.send({ type: "response.cancel" });

            return;
          }
          if (listener && !idleTimer.isActive("response")) {
            listener.block(true);
            listener.responseStarted();
          }
          personaTurns.responseStarted();
          idleTimer.begin("response");
          assistantSpeakingRef.current = true;
          assistantStartedAtRef.current ??= Date.now();
          syncPhase();

          return;
        case "assistant_finished": {
          const replyQueued = responseGate.finished();

          personaTurns.responseFinished();
          idleTimer.end("response");
          // A tool reply just sent belongs to the same background turn: keep listening for it.
          if (!replyQueued) listener?.responseFinished();
          if (!idleTimer.isActive("playback")) listener?.block(false);
          assistantSpeakingRef.current = false;
          pendingUsageRef.current = sumRealtimeUsage(pendingUsageRef.current, ev.usage);
          syncPhase();

          return;
        }
        case "assistant_audio_stopped":
          assistantSpeakingRef.current = false;
          syncPhase();

          return;
        case "assistant_playback_started":
          if (listener && !listener.canPlay) {
            transportRef.current?.send({ type: "output_audio_buffer.clear" });

            return;
          }
          idleTimer.begin("playback");
          listener?.block(true);
          listener?.playbackStarted();

          return;
        case "assistant_playback_stopped":
          listener?.playbackStopped();
          idleTimer.end("playback");
          if (!idleTimer.isActive("response")) listener?.block(false);
          assistantSpeakingRef.current = false;
          syncPhase();

          return;
        case "user_transcript": {
          if (!ev.text) return;

          const id = crypto.randomUUID();
          const at = userSpeechStartedAtRef.current ?? Date.now();
          jevUtterance.current = { id, text: ev.text.slice(0, 8000) };

          setTranscript((prev) => [...prev, { id, role: "user", text: ev.text }]);
          turnBufferRef.current.push({ id, role: "user", text: ev.text, at });
          onCaptionChange?.({ role: "user", text: ev.text });
          if (callPersonaRef.current) personaTurns.transcript(ev.text, ev.itemId);

          return;
        }
        case "assistant_transcript_delta":
          if (ev.delta) {
            onCaptionChange?.({ role: "assistant", text: ev.delta, interim: true });
          }

          return;
        case "assistant_transcript": {
          const at = assistantStartedAtRef.current ?? Date.now();

          assistantStartedAtRef.current = null;

          if (!ev.text) return;

          const id = crypto.randomUUID();

          setTranscript((prev) => [...prev, { id, role: "assistant", text: ev.text }]);
          turnBufferRef.current.push({ id, role: "assistant", text: ev.text, at });
          onCaptionChange?.({ role: "assistant", text: ev.text });
          scheduleFlush();

          // Chat reads the persona's voice replies from its log; the gate logged the user side.
          if (callPersonaRef.current) {
            void fetch("/api/personas/log", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                personaSessionId: callPersonaRef.current,
                surface: "voice",
                entries: [{ role: "assistant", text: ev.text.slice(0, 4_800) }],
              }),
            }).catch(() => undefined);
          }

          return;
        }
        case "tool_call":
          if (listener && !listener.canRespond) return;
          if (ev.name === "search_memories") {
            // Locked principle 2 (docs/speak/tool-behavior.md): a caption, never a spoken
            // "let me check" — and shown at call start so it costs no round-trip.
            onCaptionChange?.({ role: "system", text: "Recalling…", interim: true });
          }

          void handleToolCall({ call_id: ev.callId, name: ev.name, arguments: ev.args });

          return;
        case "error":
          // Deleting a screen item that `retention_ratio` truncation already evicted, say. The
          // call is fine; the user should never see it.
          if (isAmbientClientEvent(ev.clientEventId)) return;
          // A create that landed while a response was still active: re-queue, don't surface.
          if (ev.code === ACTIVE_RESPONSE_ERROR_CODE) {
            responseGate.rejected();

            return;
          }
          // Any other refusal of our create: nothing is active, so don't hold the next one.
          responseGate.failed(ev.clientEventId);
          setError(ev.message);
          // A rejected session.update or tool output lands here; keep it in the call's record.
          setTranscript((prev) => [
            ...prev,
            { id: `error-${Date.now()}`, role: "system", text: `Realtime error — ${ev.message}` },
          ]);

          return;
        default:
          return;
      }
    },
    [
      handleToolCall,
      idleTimer,
      markPersonaTurn,
      onCaptionChange,
      personaTurns,
      responseGate,
      scheduleFlush,
      syncPhase,
      voiceTime,
    ]
  );

  const connect = useCallback(
    async (options?: {
      continuity?: import("@/lib/continuity/schema").ContinuitySelection;
      threadPolicy?: SpeakThreadPolicy;
      resumeSessionId?: string;
      /** Continue this thread whatever the policy says; the session route checks ownership. */
      threadId?: string;
      voice?: SpeakRealtimeVoice;
      subagentSeed?: SpeakSubagentSeed;
      stage?: boolean;
      stageSettings?: StageTurnSettings;
    }) => {
      if (connectingRef.current || connectedRef.current) return;

      connectingRef.current = true;
      const generation = ++connectionGenerationRef.current;
      const isCurrentAttempt = () => connectionGenerationRef.current === generation;

      setConnecting(true);
      setError(null);

      // A retry resumes the attempt that failed: that settles its record, frees the concurrency
      // slot it holds, and keeps its thread and clock.
      let resumeSessionId = options?.resumeSessionId;
      let retryFailure: ConnectFailure | null = null;
      let callStartedAt = 0;

      try {
        let mint: SessionMintResponse;
        let transport: VoiceTransport;

        for (let attempt = 0; ; attempt++) {
          const attemptTransport = transportFactoryRef.current();
          const isCurrentTransport = () =>
            isCurrentAttempt() && transportRef.current === attemptTransport;

          transport = attemptTransport;
          transportRef.current = transport;
          // Unsupported origins and denied microphones must not mint or reserve a session.
          await transport.prepare?.();
          if (!isCurrentAttempt()) return;
          // A resume settles the held call through the mint; anything else must end it first.
          if (!resumeSessionId && heldSessionRef.current) {
            await releaseHeldSession();
            if (!isCurrentAttempt()) return;
          }

          const mintRes = await fetch("/api/ai/speak/realtime/session", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              stage: options?.stage,
              stageSettings: options?.stageSettings,
              // Subagent calls speak as their worker, never as a persona.
              personaSessionId:
                options?.subagentSeed || options?.stage
                  ? undefined
                  : (personaSessionIdRef.current ?? undefined),
              modalities: modalitiesRef.current,
              memory: memoryEnabledRef.current,
              threadPolicy: options?.threadPolicy ?? threadPolicyRef.current,
              threadId: options?.threadId,
              continuity: resumeSessionId ? undefined : options?.continuity,
              resumeSessionId,
              retryAfterConnectFailure: retryFailure ?? undefined,
              withoutThreadContext: retryFailure ? true : undefined,
              voice: options?.voice,
              // Fresh Speak-to seed only on the first mint; retries keep thread continuity without
              // re-billing a full subagent preamble rewrite.
              subagentSeed: retryFailure ? undefined : options?.subagentSeed,
            }),
          });

          mint = (await mintRes.json()) as SessionMintResponse;

          if (!isCurrentAttempt()) {
            // The user ended the attempt while minting. Release only that late session.
            if (mint.sessionId) {
              void fetch("/api/ai/speak/realtime/end", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ sessionId: mint.sessionId }),
              }).catch(() => undefined);
            }

            return;
          }

          if (!mintRes.ok || !mint.clientSecret || !mint.sessionId) {
            throw new Error(mint.error ?? "Failed to start Realtime session");
          }

          applyBudget(mint.budget);
          // The server only returns base instructions when it applied the persona.
          personaTurns.reset();
          baseInstructionsRef.current = mint.baseInstructions ?? "";
          callPersonaRef.current = mint.baseInstructions
            ? (personaSessionIdRef.current ?? null)
            : null;
          sessionIdRef.current = mint.sessionId;
          stageRef.current = mint.stage === true;
          stageSettingsRef.current = mint.stageSettings ?? options?.stageSettings;
          setStage(stageRef.current);
          setJevStage(stageSettingsRef.current?.jevStage === true);
          jevUtterance.current = null;
          setSessionId(mint.sessionId);
          threadIdRef.current = mint.threadId;
          setThreadId(mint.threadId);
          callStartedAt = mint.startedAt ?? Date.now();
          setStartedAt(callStartedAt);
          heldSessionRef.current = null;
          setResumedThread(
            mint.resumed && mint.threadId
              ? { threadId: mint.threadId, title: mint.threadTitle ?? null }
              : null
          );
          turnBufferRef.current = [];
          pendingUsageRef.current = null;
          screenDelivery.reset();
          if (mint.toolNames) {
            const toolsLine = formatSpeakSessionTools({
              toolNames: mint.toolNames,
              modalities: mint.modalities,
            });

            setTranscript((prev) => [
              ...prev,
              { id: `tools-${mint.sessionId}`, role: "system", text: toolsLine },
            ]);
          }

          const audioEl = audioElRef.current ?? document.createElement("audio");

          audioEl.autoplay = true;
          audioElRef.current = audioEl;

          try {
            await transport.connect(
              { clientSecret: mint.clientSecret },
              {
                onServerEvent: (raw) => {
                  if (isCurrentTransport()) handleDataEvent(raw);
                },
                onRemoteStream: (stream) => {
                  if (!isCurrentTransport()) return;
                  audioEl.srcObject = stream;
                  setStreams((prev) => ({ ...prev, remote: stream }));
                },
                onClosed: (reason) => {
                  if (!isCurrentTransport()) return;
                  setError(reason);
                  void teardown({ notifyServer: true, stopReason: "connection loss" });
                },
              }
            );
            if (!isCurrentAttempt()) return;
            break;
          } catch (err) {
            if (!isCurrentAttempt()) return;
            if (attempt >= CONNECT_RETRY_LIMIT || !isRetryableConnectError(err)) throw err;

            transport.close();
            transportRef.current = null;
            retryFailure = connectFailureOf(err);
            resumeSessionId = mint.sessionId;
            await new Promise((resolve) => setTimeout(resolve, CONNECT_RETRY_DELAY_MS));
            if (!isCurrentAttempt()) return;
          }
        }

        setStreams({ local: transport.localStream, remote: transport.remoteStream });

        // The mic is open and unmuted: only now may a reload of this call rejoin it.
        recordMicIntent(callStartedAt, "live");
        connectedRef.current = true;
        connectingRef.current = false;
        voiceTime.connect({
          transport,
          key: mint.stage
            ? mint.stageTimeKey ?? null
            : mint.threadId && `${mint.threadId}:${callPersonaRef.current ?? ""}`,
          startedAt: mint.startedAt ?? Date.now(),
          resumed: mint.resumed === true && !retryFailure,
          // An SDP retry also inherits a session, but the failed call never went live.
          reconnected: mint.continued === true && Boolean(options?.resumeSessionId),
          lastTurnAt: mint.lastTurnAt,
        });
        setConnected(true);
        setConnecting(false);
        setPaused(false);
        setPhaseSafe("idle");
        onCaptionChange?.({
          role: "system",
          text: options?.resumeSessionId
            ? "Reconnected — still here."
            : mint.resumed && !retryFailure
              ? "Connected — picking up where you left off."
              : "Connected — speak naturally. Tap End to hang up.",
        });
        startHeartbeat();
        idleTimer.reset();
      } catch (err) {
        // Permission prompts and requests can settle after End or a newer Start.
        if (!isCurrentAttempt()) return;
        const msg = err instanceof Error ? err.message : "Failed to connect";

        setError(msg);
        setConnecting(false);
        await teardown({
          notifyServer: true,
          connectFailure: err instanceof RealtimeConnectError ? connectFailureOf(err) : undefined,
        });
        onCaptionChange?.({ role: "system", text: msg });
      }
    },
    [
      applyBudget,
      handleDataEvent,
      idleTimer,
      onCaptionChange,
      personaTurns,
      releaseHeldSession,
      screenDelivery,
      setPhaseSafe,
      startHeartbeat,
      teardown,
      voiceTime,
    ]
  );

  /**
   * The idle timer's action. Ends the call — settling the server session, releasing the mic and
   * the concurrency slot — but keeps the bar up and the thread in hand, so `resume` continues
   * the same conversation. Nothing bills while paused.
   */
  const pauseForIdle = useCallback(async () => {
    if (!connectedRef.current) return;

    pausedThreadIdRef.current = threadIdRef.current;
    // Set alongside teardown's state so no render sees "disconnected and not paused" — that
    // frame would start the bar's exit animation. A stale error would read as a failed resume.
    setPaused(true);
    setError(null);
    await teardown({ notifyServer: true, stopReason: "idle pause" });
    onCaptionChange?.({ role: "system", text: "Paused after a quiet stretch — resume anytime." });
  }, [onCaptionChange, teardown]);

  pauseForIdleRef.current = () => void pauseForIdle();

  /**
   * Picks a paused call back up on the thread it was writing to. The mint rehydrates it through
   * the resume preamble (summary plus recent turns), the same path as any resumed thread. A
   * failure leaves the call paused, so the bar still offers another try.
   */
  const resume = useCallback(
    () =>
      connect({
        resumeSessionId: heldSessionRef.current ?? undefined,
        threadId: pausedThreadIdRef.current ?? undefined,
        stage: stageRef.current,
        stageSettings: stageSettingsRef.current,
      }),
    [connect]
  );

  /** Fresh thread regardless of the hook's default policy. */
  const startNew = useCallback(() => connect({ threadPolicy: "new" }), [connect]);

  /**
   * Rejoins a call that outlived the page. A reload kills the peer connection but not the server
   * session, so without this the user is silently dropped mid-conversation with a billing record
   * still ticking. Mints a *new* call against the same thread and clock; there is roughly a
   * second of dead air while ICE completes, and no new mic permission prompt.
   *
   * Rejoining opens a live mic with no gesture, so it happens only for a call this browser last
   * saw live and unmuted (`lib/speak/mic-intent.ts`). Any other active call stays closed and shows
   * as paused, so the user can resume or end it and free its slot. Discovery alone never ends the
   * server session, because another tab or device may still be on it.
   *
   * Returns whether a rejoin was attempted.
   */
  const resumeIfActive = useCallback(async (): Promise<boolean> => {
    if (connectedRef.current || connectingRef.current) return false;
    const generation = connectionGenerationRef.current;

    try {
      const res = await fetch("/api/ai/speak/realtime/active");

      if (!res.ok) return false;

      const data = (await res.json()) as ActiveSessionResponse;

      // A manual Start or End while discovery was pending owns the user's intent now.
      if (!data.session || connectionGenerationRef.current !== generation) return false;

      if (readMicIntent(data.session.startedAt) !== "live") {
        heldSessionRef.current = data.session.sessionId;
        pausedThreadIdRef.current = data.session.threadId;
        setPaused(true);

        return false;
      }
      await connect({ resumeSessionId: data.session.sessionId });

      return true;
    } catch {
      // Offline or the route is unreachable: stay idle rather than surfacing an error the user
      // did not ask for. They can always start a session by hand.
      return false;
    }
  }, [connect]);

  /**
   * Silent subagent progress via `POST /api/ai/speak/realtime/progress`.
   * Updates model context only — no `response.create`.
   */
  const sendSubagentProgress = useCallback(
    async (args: {
      agentId: string;
      role?: string;
      name?: string;
      progress: string;
    }): Promise<boolean> => {
      const sid = sessionIdRef.current;
      const transport = transportRef.current;

      if (!sid || !transport || !connectedRef.current) return false;

      try {
        const res = await fetch("/api/ai/speak/realtime/progress", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: sid, ...args }),
        });

        if (!res.ok) return false;

        const data = (await res.json()) as { body?: string };
        const item = buildSubagentProgressItem(data.body ?? "");

        if (item && transportRef.current === transport && connectedRef.current) {
          transport.send(item);

          return true;
        }
      } catch {
        return false;
      }

      return false;
    },
    []
  );

  /**
   * Spoken subagent milestone via `POST /api/ai/speak/realtime/milestone`.
   * Follows the item with `response.create` so the model announces.
   */
  const sendSubagentMilestone = useCallback(
    async (args: {
      agentId: string;
      role?: string;
      name?: string;
      milestone: string;
      progress?: string;
    }): Promise<boolean> => {
      const sid = sessionIdRef.current;
      const transport = transportRef.current;

      if (!sid || !transport || !connectedRef.current || listenerRef.current) return false;

      try {
        const res = await fetch("/api/ai/speak/realtime/milestone", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ sessionId: sid, ...args }),
        });

        if (!res.ok) return false;

        const data = (await res.json()) as { body?: string };
        const item = buildSubagentMilestoneItem(data.body ?? "");

        if (
          item &&
          transportRef.current === transport &&
          connectedRef.current &&
          !listenerRef.current
        ) {
          transport.send(item);
          responseGate.request(transport);

          return true;
        }
      } catch {
        return false;
      }

      return false;
    },
    [responseGate]
  );

  useEffect(() => {
    function readJevReply(event: Event) {
      const text = (event as CustomEvent<unknown>).detail;
      const transport = transportRef.current;

      if (!stageSettingsRef.current?.jevStage || !connectedRef.current || !transport || typeof text !== "string") return;
      const announce =
        !listenerRef.current && !userSpeakingRef.current && !assistantSpeakingRef.current;
      if (announce) voiceTime.cue();
      const created = transport.send({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "system",
          content: [{
            type: "input_text",
            text: `[Jev reply] ${announce ? "Speak this reply now." : "Retain this reply as context only."} ${JSON.stringify(text.slice(0, 3500))}`,
          }],
        },
      });

      if (created && announce) responseGate.request(transport);
    }

    window.addEventListener(JEV_STAGE_REPLY_EVENT, readJevReply);
    return () => window.removeEventListener(JEV_STAGE_REPLY_EVENT, readJevReply);
  }, [responseGate, voiceTime]);

  const disconnect = useCallback(async (waitForServer = false) => {
    setPaused(false);
    void releaseHeldSession();
    await teardown({ notifyServer: true, waitForServer });
    onCaptionChange?.({ role: "system", text: "Session ended." });
  }, [onCaptionChange, releaseHeldSession, teardown]);

  const resetSession = useCallback(async () => {
    setPaused(false);
    void releaseHeldSession();
    voiceTime.clear();
    await teardown({ notifyServer: true });
    turnBufferRef.current = [];
    setTranscript([]);
    setResumedThread(null);
    setError(null);
    setBudget(null);
    onBudgetChange?.(null);
    onCaptionChange?.({ role: "system", text: "" });
  }, [onBudgetChange, onCaptionChange, releaseHeldSession, teardown, voiceTime]);

  /**
   * Inject a typed/UI text event into the live Realtime conversation (stretch for
   * Aion presence). Returns false when the data channel is not open.
   */
  const sendTextEvent = useCallback(
    (text: string): boolean => {
      const transport = transportRef.current;
      const trimmed = text.trim();

      if (!transport || !connectedRef.current || !trimmed || listenerRef.current) return false;

      voiceTime.cue();
      const created = transport.send({
        type: "conversation.item.create",
        item: {
          type: "message",
          role: "user",
          content: [{ type: "input_text", text: trimmed }],
        },
      });

      if (!created) return false;

      // Typed text into a persona call goes through the same respond-or-hold gate as speech.
      if (callPersonaRef.current) {
        markPersonaTurn("heard", "Heard");
        personaTurns.transcript(trimmed);

        return true;
      }

      return responseGate.request(transport);
    },
    [markPersonaTurn, personaTurns, responseGate, voiceTime]
  );

  /**
   * A new subject or painting photo mid-call: fetch the current persona block and replace the
   * instructions with one `session.update`. Instructions, not a conversation item, so the
   * project state survives truncation. Only `instructions` changes; turn detection stays as
   * minted.
   */
  const refreshedRevisionRef = useRef<string | null>(null);

  useEffect(() => {
    const sid = sessionIdRef.current;
    const persona = callPersonaRef.current;
    const transport = transportRef.current;

    if (!connected || !sid || !persona || !transport || !personaRevision) return;
    // The mint already carried the revision current at connect time.
    if (refreshedRevisionRef.current === null) {
      refreshedRevisionRef.current = `${sid}:${personaRevision}`;

      return;
    }
    if (refreshedRevisionRef.current === `${sid}:${personaRevision}`) return;
    refreshedRevisionRef.current = `${sid}:${personaRevision}`;

    const controller = new AbortController();

    void fetch("/api/ai/speak/realtime/persona", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({ sessionId: sid, personaSessionId: persona }),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as { instructions?: unknown };

        if (
          typeof data.instructions !== "string" ||
          transportRef.current !== transport ||
          sessionIdRef.current !== sid
        ) {
          return;
        }
        transport.send({
          type: "session.update",
          session: {
            type: "realtime",
            instructions: `${baseInstructionsRef.current}${data.instructions}`,
          },
        });
      })
      .catch(() => undefined);

    return () => controller.abort();
  }, [connected, personaRevision]);

  useEffect(() => {
    if (!connected) refreshedRevisionRef.current = null;
  }, [connected]);

  useEffect(() => {
    return () => {
      void teardown({ notifyServer: true });
    };
  }, [teardown]);

  return {
    stage,
    jevStage,
    phase,
    /** Persona calls only: what happened to the latest utterance. */
    personaTurn,
    connected,
    connecting,
    /** Ended by the idle timer; `resume` continues it. See `lib/speak/voice-idle.ts`. */
    paused,
    background,
    /** Mute belongs to the call, not to a page: only `setMuted(false)` or a new call lifts it. */
    muted,
    setMuted: setMicrophoneMuted,
    error,
    sessionId,
    threadId,
    resumedThread,
    budget,
    transcript,
    /** Epoch ms the conversation began, across reloads. `null` when idle. */
    startedAt,
    /** What the model was last told about the screen; the dev "Sees:" chip reads it. */
    screenContext,
    /** Mic and model audio for the live bar's waveform analyser. */
    localStream: streams.local,
    remoteStream: streams.remote,
    connect,
    startNew,
    resume,
    resumeIfActive,
    /**
     * Tells the model what the user is now looking at, replacing what it was told before. Stable
     * across renders. See `lib/speak/screen-context-delivery.ts`.
     */
    sendScreenContext: screenDelivery.send,
    sendSubagentProgress,
    sendSubagentMilestone,
    disconnect,
    resetSession,
    sendTextEvent,
    setAudioElement: (el: HTMLAudioElement | null) => {
      audioElRef.current = el;
    },
  };
}
