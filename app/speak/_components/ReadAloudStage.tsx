"use client";

import type { TTSError, TTSStatus } from "@/hooks/use-tts";

import { useCallback, useEffect, useMemo, useReducer, useRef } from "react";
import { useReducedMotion } from "framer-motion";

import { ReadAloudView } from "./ReadAloudView";

import { useTTS } from "@/hooks/use-tts";
import { chunkTextForSpeak } from "@/lib/speak/chunk-text";
import {
  IDLE_READ_ALOUD,
  isReadAloudActive,
  readAloudStatusLine,
  readAloudTransition,
  type ReadAloudCommand,
  type ReadAloudEvent,
  type ReadAloudSession,
} from "@/lib/speak/read-aloud-session";
import { validateSpeakInput } from "@/lib/speak/token-limit";

/**
 * Read aloud: paste text, hear it in Organic's voice with the spoken words lit as they go.
 *
 * This container owns playback: the TTS hook, the session machine, Escape, and teardown when
 * the stage leaves. `ReadAloudView` owns the layout, so every state can be rendered on its own.
 *
 * The draft is owned by the shell (`text` / `onTextChange`) so switching to Live and back keeps
 * it. It stays in memory only: nothing the user pastes is written to storage here.
 */
export function ReadAloudStage({
  text,
  onTextChange,
  onExit,
}: {
  text: string;
  onTextChange: (next: string) => void;
  onExit?: () => void;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const reduceMotion = useReducedMotion();

  // The session lives in a ref as well as state: audio events arrive outside React's render,
  // and each must see the transition before it, not the last rendered value.
  const sessionRef = useRef<ReadAloudSession>(IDLE_READ_ALOUD);
  const [session, setSession] = useReducer(
    (_: ReadAloudSession, next: ReadAloudSession) => next,
    IDLE_READ_ALOUD
  );
  const runCommandRef = useRef<(command: ReadAloudCommand) => void>(() => {});

  const send = useCallback((event: ReadAloudEvent) => {
    const { session: next, command } = readAloudTransition(sessionRef.current, event);

    sessionRef.current = next;
    setSession(next);
    if (command) runCommandRef.current(command);
  }, []);

  const speech = useTTS({
    audioRef,
    autoplay: true,
    showNativeControls: false,
    onStatusChange: useCallback(
      (status: TTSStatus) => {
        if (status === "playing") send({ type: "audio-playing" });
        else if (status === "paused") send({ type: "audio-paused" });
        else if (status === "error") send({ type: "audio-failed", error: { kind: "playback" } });
      },
      [send]
    ),
    onEnded: useCallback(() => send({ type: "audio-ended" }), [send]),
    onError: useCallback((error: TTSError) => send({ type: "audio-failed", error }), [send]),
  });

  const { streamAudio, close, pause, play } = speech;

  runCommandRef.current = (command) => {
    if (command.type === "speak") {
      // Failures reach the session through onError; the rejection itself carries nothing more.
      streamAudio({ text: command.text, processText: true }).catch(() => {});
    } else if (command.type === "halt") {
      void close();
    } else {
      audioRef.current?.pause();
    }
  };

  // Leaving Read aloud (Live, another page) ends the read: nothing keeps talking off-screen.
  const closeRef = useRef(close);

  closeRef.current = close;
  useEffect(() => {
    // React detaches refs before this cleanup runs, so hold the element itself.
    const audio = audioRef.current;

    return () => {
      sessionRef.current = IDLE_READ_ALOUD;
      audio?.pause();
      void closeRef.current();
    };
  }, []);

  const validation = useMemo(() => validateSpeakInput(text), [text]);
  const trimmed = text.trim();
  const passages = useMemo(
    () => (validation.ok ? chunkTextForSpeak(text) : []),
    [text, validation.ok]
  );
  const words = useMemo(() => (trimmed ? trimmed.split(/\s+/).length : 0), [trimmed]);

  const active = isReadAloudActive(session);
  const canStart = !active && validation.ok && passages.length > 0;
  const statusLine = readAloudStatusLine(session);

  const { prime } = speech;
  const handleStart = useCallback(() => {
    if (!canStart) return;
    // Inside the tap: unlocks the audio element on iOS Safari, where the first passage arrives
    // after the gesture has expired. The hook ignores the silent primer's own events.
    prime();
    send({ type: "start", passages });
  }, [canStart, passages, prime, send]);

  const handleStop = useCallback(() => send({ type: "stop" }), [send]);

  // Escape stops from anywhere on the page while something is reading.
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      send({ type: "stop" });
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, send]);

  const alignment =
    speech.mergedAlignment?.normalizedAlignment ?? speech.mergedAlignment?.alignment ?? null;

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col">
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- hidden TTS playback; the passage is shown as text */}
      <audio ref={audioRef} className="hidden" />
      <ReadAloudView
        activeIndices={speech.currentCharacterIndices}
        alignment={alignment}
        canStart={canStart}
        passageCount={passages.length}
        reduceMotion={Boolean(reduceMotion)}
        session={session}
        statusLine={statusLine}
        text={text}
        validation={validation}
        words={words}
        onExit={onExit}
        onPause={pause}
        onPlay={play}
        onRetry={() => send({ type: "retry" })}
        onStart={handleStart}
        onStop={handleStop}
        onTextChange={onTextChange}
      />
    </div>
  );
}
