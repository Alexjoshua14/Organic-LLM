"use client";

import type { TTSError, TTSStatus } from "@/hooks/use-tts";

import { useCallback, useEffect, useId, useMemo, useReducer, useRef } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { AudioLines, Eraser, Loader2, Pause, Play, RotateCcw, Square } from "lucide-react";

import { ReadAloudPassage } from "./ReadAloudPassage";
import { SpeakModeSwitch } from "./SpeakModeSwitch";
import { SPEAK_HEADER_CLEARANCE } from "./speak-chrome-clearance";
import {
  SPEAK_STAGE_EASE,
  SPEAK_STATUS_ENTER_MS,
  SPEAK_STATUS_EXIT_MS,
} from "./speak-stage-timing";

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
import { SPEAK_MAX_INPUT_TOKENS, validateSpeakInput } from "@/lib/speak/token-limit";
import { glass } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

/**
 * Read aloud: paste text, hear it in Organic's voice with the spoken words lit as they go.
 *
 * Layout keeps three regions apart so none can crowd out another: the header, a scrolling
 * reading area, and a dock that never scrolls. Stop lives in the dock, so it stays on screen
 * however long the text is, whenever anything is preparing, playing, paused or failed.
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
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();
  const ids = { help: useId(), count: useId(), status: useId() };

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

  const handleStart = useCallback(() => {
    if (!canStart) return;
    send({ type: "start", passages });
  }, [canStart, passages, send]);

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

  // The control the user pressed can unmount as the dock changes (Read aloud → Stop). Keep
  // keyboard focus in the dock instead of dropping it on the page body.
  const phaseSeenRef = useRef(false);

  useEffect(() => {
    // Not on mount: arriving on the page must not move focus.
    if (!phaseSeenRef.current) {
      phaseSeenRef.current = true;

      return;
    }
    if (document.activeElement && document.activeElement !== document.body) return;
    dockRef.current?.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
  }, [session.phase]);

  const alignment =
    speech.mergedAlignment?.normalizedAlignment ?? speech.mergedAlignment?.alignment ?? null;
  const currentPassage = session.passages[session.index] ?? "";

  const limitText = `${validation.tokens.toLocaleString()} / ${SPEAK_MAX_INPUT_TOKENS.toLocaleString()} tokens`;

  return (
    <div className="relative flex h-full min-h-0 w-full flex-col">
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- hidden TTS playback; the passage is shown as text */}
      <audio ref={audioRef} className="hidden" />

      {onExit ? (
        <header className={cn("relative z-20 flex shrink-0 items-center", SPEAK_HEADER_CLEARANCE)}>
          <SpeakModeSwitch mode="read" onChange={onExit} />
        </header>
      ) : null}

      <section
        aria-label="Start reading"
        className="relative flex min-h-0 flex-1 flex-col px-inset-md pt-stack-lg sm:px-inset-xl"
      >
        <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-stack-md">
          {active ? (
            <ReadAloudPassage
              activeIndices={speech.currentCharacterIndices}
              alignment={session.phase === "preparing" ? null : alignment}
              passageLabel={
                session.passages.length > 1
                  ? `Passage ${session.index + 1} of ${session.passages.length}`
                  : null
              }
              reduceMotion={Boolean(reduceMotion)}
              text={currentPassage}
            />
          ) : (
            <>
              <div className="flex shrink-0 flex-col gap-stack-xs">
                <h1 className="font-commissioner text-2xl font-light tracking-tight text-foreground sm:text-3xl">
                  Read aloud
                </h1>
                <p
                  className="text-sm leading-relaxed text-foreground/80 sm:text-base"
                  id={ids.help}
                >
                  Paste or write anything up to {SPEAK_MAX_INPUT_TOKENS.toLocaleString()} tokens.
                  Organic reads it in passages and lights each word as it speaks.
                </p>
              </div>

              <div
                className={cn(
                  glass({ opaque: true, border: "all" }),
                  "flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl"
                )}
              >
                <label className="sr-only" htmlFor={`${ids.help}-text`}>
                  Text to read aloud
                </label>
                <textarea
                  ref={textareaRef}
                  aria-describedby={`${ids.help} ${ids.count}`}
                  aria-invalid={!validation.ok}
                  className="organic-focus min-h-48 w-full flex-1 resize-none bg-transparent p-inset-lg text-base leading-relaxed text-foreground placeholder:text-foreground/60 sm:p-inset-xl sm:text-lg"
                  id={`${ids.help}-text`}
                  placeholder="Paste an article, a script, notes or any block of text…"
                  value={text}
                  onChange={(event) => onTextChange(event.target.value)}
                />
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-inline-sm border-t border-border/50 px-inset-lg py-stack-sm text-sm text-foreground/80">
                  <p id={ids.count}>
                    {!trimmed ? (
                      "Nothing to read yet"
                    ) : validation.ok ? (
                      <>
                        {words.toLocaleString()} {words === 1 ? "word" : "words"}
                        <span aria-hidden> · </span>
                        {passages.length > 1 ? `${passages.length} passages · ` : ""}
                        <span className="tabular-nums">about {limitText}</span>
                      </>
                    ) : (
                      <span className="text-destructive" role="alert">
                        {validation.message}
                      </span>
                    )}
                  </p>
                  {text ? (
                    <button
                      className="organic-focus flex min-h-11 items-center gap-inline-xs rounded-full px-inset-md text-foreground/80 transition-colors hover:text-foreground"
                      type="button"
                      onClick={() => {
                        onTextChange("");
                        textareaRef.current?.focus();
                      }}
                    >
                      <Eraser aria-hidden className="size-4" />
                      Clear
                    </button>
                  ) : null}
                </div>
              </div>
            </>
          )}
        </div>
      </section>

      <footer className="relative z-20 flex shrink-0 flex-col items-center gap-stack-sm px-inset-md scroll-area-safe-bottom pt-stack-md sm:px-inset-xl">
        <StatusLine
          id={ids.status}
          reduceMotion={Boolean(reduceMotion)}
          session={session}
          text={statusLine}
        />

        <div
          ref={dockRef}
          aria-describedby={ids.status}
          aria-label="Playback"
          className="flex flex-wrap items-center justify-center gap-inline-md"
          role="group"
        >
          {!active ? (
            <DockButton
              disabled={!canStart}
              icon={<Play aria-hidden className="size-5" />}
              label="Start reading"
              primary
              onClick={handleStart}
            />
          ) : null}

          {session.phase === "playing" ? (
            <DockButton
              icon={<Pause aria-hidden className="size-5" />}
              label="Pause"
              onClick={pause}
            />
          ) : null}

          {session.phase === "paused" ? (
            <DockButton
              icon={<Play aria-hidden className="size-5" />}
              label={session.blocked ? "Play" : "Resume"}
              primary
              onClick={play}
            />
          ) : null}

          {session.phase === "error" ? (
            <DockButton
              icon={<RotateCcw aria-hidden className="size-5" />}
              label="Try again"
              primary
              onClick={() => send({ type: "retry" })}
            />
          ) : null}

          {active ? (
            <DockButton
              icon={<Square aria-hidden className="size-4" />}
              keyShortcut="Escape"
              label={session.phase === "error" ? "Back to text" : "Stop"}
              title={session.phase === "error" ? undefined : "Stop reading (Esc)"}
              onClick={handleStop}
            />
          ) : null}
        </div>
      </footer>
    </div>
  );
}

function StatusLine({
  id,
  text,
  session,
  reduceMotion,
}: {
  id: string;
  text: string;
  session: ReadAloudSession;
  reduceMotion: boolean;
}) {
  const failed = session.phase === "error";

  return (
    // Announces phase changes only (a few per passage), never per word.
    <div
      aria-live={failed ? "assertive" : "polite"}
      className="flex min-h-6 items-center justify-center text-center"
      id={id}
      role={failed ? "alert" : "status"}
    >
      {/* Screen readers get the new line at once; the visible line cross-fades. */}
      <span className="sr-only">{text}</span>
      <AnimatePresence initial={false} mode="wait">
        {text ? (
          <motion.p
            key={text}
            aria-hidden
            animate={{ opacity: 1, y: 0 }}
            className={cn(
              "flex items-center gap-inline-sm text-sm sm:text-base",
              failed ? "text-destructive" : "text-foreground/90"
            )}
            exit={{
              opacity: 0,
              y: reduceMotion ? 0 : -4,
              transition: { duration: reduceMotion ? 0 : SPEAK_STATUS_EXIT_MS / 1000 },
            }}
            initial={{ opacity: 0, y: reduceMotion ? 0 : 4 }}
            transition={{
              duration: reduceMotion ? 0 : SPEAK_STATUS_ENTER_MS / 1000,
              ease: SPEAK_STAGE_EASE,
            }}
          >
            {session.phase === "preparing" ? (
              <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
            ) : null}
            {session.phase === "playing" ? (
              <AudioLines aria-hidden className="size-4 text-foreground/80" />
            ) : null}
            {text}
          </motion.p>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

function DockButton({
  label,
  title,
  icon,
  primary,
  disabled,
  keyShortcut,
  onClick,
}: {
  label: string;
  title?: string;
  icon: React.ReactNode;
  primary?: boolean;
  disabled?: boolean;
  keyShortcut?: string;
  onClick: () => void;
}) {
  return (
    <button
      aria-keyshortcuts={keyShortcut}
      className={cn(
        "organic-focus flex min-h-12 min-w-28 items-center justify-center gap-inline-sm rounded-full px-inset-xl text-base font-medium transition-[background-color,color,opacity] disabled:cursor-not-allowed disabled:opacity-50 motion-reduce:transition-none",
        primary
          ? "bg-foreground text-background shadow-lg shadow-foreground/20 enabled:hover:bg-foreground/90"
          : cn(
              glass({ opaque: true, border: "all" }),
              "text-foreground enabled:hover:bg-foreground/[0.08]"
            )
      )}
      disabled={disabled}
      title={title}
      type="button"
      onClick={onClick}
    >
      {icon}
      {label}
    </button>
  );
}
