"use client";

import type { AlignmentData } from "@/lib/schemas/tts";

import { useEffect, useId, useLayoutEffect, useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { AudioLines, Eraser, Loader2, Pause, Play, RotateCcw, Square } from "lucide-react";

import { ReadAloudPassage } from "./ReadAloudPassage";
import { READ_ALOUD_TEXT, READ_ALOUD_TEXT_AREA } from "./read-aloud-type";
import { SpeakModeSwitch } from "./SpeakModeSwitch";
import { SPEAK_HEADER_CLEARANCE } from "./speak-chrome-clearance";
import {
  SPEAK_STAGE_EASE,
  SPEAK_STATUS_ENTER_MS,
  SPEAK_STATUS_EXIT_MS,
} from "./speak-stage-timing";

import { isReadAloudActive, type ReadAloudSession } from "@/lib/speak/read-aloud-session";
import {
  SPEAK_MAX_INPUT_TOKENS,
  SPEAK_NEAR_LIMIT_RATIO,
  type validateSpeakInput,
} from "@/lib/speak/token-limit";
import { glass } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

export type ReadAloudViewProps = {
  text: string;
  onTextChange: (next: string) => void;
  session: ReadAloudSession;
  /** What the session is doing, in words. Empty while editing (unless a read just finished). */
  statusLine: string;
  validation: ReturnType<typeof validateSpeakInput>;
  words: number;
  passageCount: number;
  canStart: boolean;
  alignment: AlignmentData | null;
  activeIndices: Set<number>;
  reduceMotion: boolean;
  onStart: () => void;
  onStop: () => void;
  onPause: () => void;
  onPlay: () => void;
  onRetry: () => void;
  onExit?: () => void;
};

/**
 * Read aloud's layout, with no playback logic (that lives in `ReadAloudStage`).
 *
 * One frame holds the text: the editor while writing, the passage being read while listening,
 * with the same type in the same place. A bar attached to the bottom of the frame carries
 * everything about the text (its size, then what is being read) and every control (Start, then
 * Pause / Resume and Stop). The text area is the only thing that scrolls, so however long the
 * text is, the bar and its Stop stay on screen.
 */
export function ReadAloudView({
  text,
  onTextChange,
  session,
  statusLine,
  validation,
  words,
  passageCount,
  canStart,
  alignment,
  activeIndices,
  reduceMotion,
  onStart,
  onStop,
  onPause,
  onPlay,
  onRetry,
  onExit,
}: ReadAloudViewProps) {
  const ids = { title: useId(), count: useId(), status: useId(), field: useId() };
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);
  const active = isReadAloudActive(session);
  const failed = session.phase === "error";

  // The editor grows with its text (the frame caps it at the screen's height and it scrolls).
  // `field-sizing: content` would do this in CSS, but Safari does not support it yet.
  useLayoutEffect(() => {
    const field = textareaRef.current;

    if (!field) return;
    const fit = () => {
      field.style.height = "auto";
      field.style.height = `${field.scrollHeight}px`;
    };

    fit();
    // Wrapping changes with the width (rotation, sidebar) and once the web font arrives.
    const observer = new ResizeObserver(fit);

    observer.observe(field.parentElement ?? field);
    void document.fonts?.ready.then(fit);

    return () => observer.disconnect();
  }, [text, active]);

  // The control the user pressed can unmount as the bar changes (Start → Pause and Stop). Keep
  // keyboard focus in the bar instead of dropping it on the page body.
  const phaseSeenRef = useRef(false);

  useEffect(() => {
    // Not on mount: arriving on the page must not move focus.
    if (!phaseSeenRef.current) {
      phaseSeenRef.current = true;

      return;
    }
    if (document.activeElement && document.activeElement !== document.body) return;
    // The main action first (Start, Resume/Play, Try again), then any other playback control.
    // Never Clear: one stray Enter there would wipe the draft. Without either, the editor.
    const controls = controlsRef.current;
    const target =
      controls?.querySelector<HTMLButtonElement>("button[data-primary]:not(:disabled)") ??
      controls?.querySelector<HTMLButtonElement>("button:not(:disabled):not([data-clear])") ??
      textareaRef.current;

    target?.focus();
  }, [session.phase]);

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {onExit ? (
        <header className={cn("relative z-20 flex shrink-0 items-center", SPEAK_HEADER_CLEARANCE)}>
          <SpeakModeSwitch mode="read" onChange={onExit} />
        </header>
      ) : null}

      {/* The mode switch already says where you are; the heading is for screen-reader navigation. */}
      <h1 className="sr-only" id={ids.title}>
        Read aloud
      </h1>

      <section
        aria-labelledby={ids.title}
        className="relative flex min-h-0 flex-1 flex-col px-inset-sm pt-stack-md scroll-area-safe-bottom sm:px-inset-xl sm:pt-stack-lg"
      >
        <div
          className={cn(
            glass({ opaque: true, border: "all" }),
            // Sized by its text, not the screen: a short note gets a short frame, a long one
            // fills the height and scrolls inside.
            "mx-auto flex min-h-0 w-full max-w-3xl flex-col overflow-hidden rounded-3xl"
          )}
        >
          {active ? (
            <ReadAloudPassage
              activeIndices={activeIndices}
              alignment={session.phase === "preparing" ? null : alignment}
              reduceMotion={reduceMotion}
              text={session.passages[session.index] ?? ""}
            />
          ) : (
            <>
              <label className="sr-only" htmlFor={ids.field}>
                Text to read aloud
              </label>
              <textarea
                ref={textareaRef}
                aria-describedby={ids.count}
                aria-invalid={!validation.ok}
                aria-keyshortcuts="Control+Enter Meta+Enter"
                className={cn(
                  "organic-focus resize-none bg-transparent placeholder:text-foreground/55",
                  READ_ALOUD_TEXT_AREA,
                  READ_ALOUD_TEXT,
                  // After the shared area, whose min-h-0 it replaces: an empty field still
                  // offers a few lines to write in.
                  "min-h-32"
                )}
                id={ids.field}
                placeholder="Paste or type something to hear it read aloud"
                value={text}
                onChange={(event) => onTextChange(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return;
                  event.preventDefault();
                  onStart();
                }}
              />
            </>
          )}

          <div className="flex shrink-0 flex-col gap-stack-sm px-inset-md pt-stack-sm pb-inset-md sm:px-inset-lg sm:pb-inset-lg">
            {active && session.passages.length > 1 ? (
              <PassageProgress index={session.index} total={session.passages.length} />
            ) : null}

            <div className="flex flex-wrap items-center justify-end gap-x-inline-md gap-y-stack-sm">
              <div className="min-w-0 flex-1 basis-56 text-sm text-foreground/80">
                {active ? (
                  <StatusText reduceMotion={reduceMotion} session={session} text={statusLine} />
                ) : (
                  <TextSize
                    finished={session.finished}
                    id={ids.count}
                    passageCount={passageCount}
                    text={text}
                    validation={validation}
                    words={words}
                  />
                )}
              </div>

              <div
                ref={controlsRef}
                aria-describedby={ids.status}
                aria-label="Playback"
                // On a phone the controls take their own row and share its width: bigger targets.
                className="flex w-full items-center gap-inline-sm *:flex-1 sm:w-auto sm:*:flex-none"
                role="group"
              >
                {!active && text ? (
                  <BarButton
                    clear
                    icon={<Eraser aria-hidden className="size-4" />}
                    label="Clear"
                    quiet
                    onClick={() => {
                      onTextChange("");
                      textareaRef.current?.focus();
                    }}
                  />
                ) : null}

                {!active ? (
                  <BarButton
                    disabled={!canStart}
                    icon={<Play aria-hidden className="size-4 fill-current" />}
                    keyShortcut="Control+Enter Meta+Enter"
                    label="Start reading"
                    primary
                    onClick={onStart}
                  />
                ) : null}

                {session.phase === "playing" ? (
                  <BarButton
                    icon={<Pause aria-hidden className="size-4 fill-current" />}
                    label="Pause"
                    onClick={onPause}
                  />
                ) : null}

                {session.phase === "paused" ? (
                  <BarButton
                    icon={<Play aria-hidden className="size-4 fill-current" />}
                    label={session.blocked ? "Play" : "Resume"}
                    primary
                    onClick={onPlay}
                  />
                ) : null}

                {failed ? (
                  <BarButton
                    icon={<RotateCcw aria-hidden className="size-4" />}
                    label="Try again"
                    primary
                    onClick={onRetry}
                  />
                ) : null}

                {active ? (
                  <BarButton
                    icon={<Square aria-hidden className="size-3.5 fill-current" />}
                    keyShortcut="Escape"
                    label={failed ? "Back to text" : "Stop"}
                    title={failed ? undefined : "Stop reading (Esc)"}
                    onClick={onStop}
                  />
                ) : null}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Announces phase changes only (a few per passage), never per word. Always mounted, so
          the first change is announced too; the visible copy sits in the bar. */}
      <div
        aria-live={failed ? "assertive" : "polite"}
        className="sr-only"
        id={ids.status}
        role={failed ? "alert" : "status"}
      >
        {statusLine}
      </div>
    </div>
  );
}

/** Words, passages and the size against the limit; the limit alone while the field is empty. */
function TextSize({
  id,
  text,
  validation,
  words,
  passageCount,
  finished,
}: {
  id: string;
  text: string;
  validation: ReturnType<typeof validateSpeakInput>;
  words: number;
  passageCount: number;
  finished: boolean;
}) {
  const limit = SPEAK_MAX_INPUT_TOKENS.toLocaleString();

  if (!text.trim()) {
    return (
      <p className="tabular-nums" id={id}>
        Up to {limit} tokens
      </p>
    );
  }

  if (!validation.ok) {
    return (
      <p id={id}>
        <span className="text-destructive" role="alert">
          {validation.message}
        </span>
      </p>
    );
  }

  const near = validation.tokens >= SPEAK_MAX_INPUT_TOKENS * SPEAK_NEAR_LIMIT_RATIO;

  return (
    <p className="tabular-nums" id={id}>
      {finished ? (
        <>
          <span className="text-foreground">Finished reading</span>
          <span aria-hidden> · </span>
        </>
      ) : null}
      {words.toLocaleString()} {words === 1 ? "word" : "words"}
      {passageCount > 1 ? (
        <>
          <span aria-hidden> · </span>
          {passageCount} passages
        </>
      ) : null}
      <span aria-hidden> · </span>
      <span className={cn(near && "font-medium text-accent-warm")}>
        {/* An estimate (about four characters a token), so it says so. */}~
        {validation.tokens.toLocaleString()} / {limit} tokens
      </span>
    </p>
  );
}

/** One mark per passage: read, being read, still to come. Real progress, not a time estimate. */
function PassageProgress({ index, total }: { index: number; total: number }) {
  return (
    <div aria-hidden className="flex items-center gap-inline-xs">
      {Array.from({ length: total }, (_, i) => (
        <span
          key={i}
          className={cn(
            "h-1 min-w-0 flex-1 rounded-full transition-colors motion-reduce:transition-none",
            i < index ? "bg-foreground/60" : i === index ? "bg-foreground" : "bg-foreground/15"
          )}
        />
      ))}
    </div>
  );
}

function StatusText({
  text,
  session,
  reduceMotion,
}: {
  text: string;
  session: ReadAloudSession;
  reduceMotion: boolean;
}) {
  const failed = session.phase === "error";

  return (
    // The live region announces; this copy is visual only.
    <div aria-hidden className="flex min-h-6 items-center">
      <AnimatePresence initial={false} mode="wait">
        <motion.p
          key={text}
          animate={{ opacity: 1, y: 0 }}
          className={cn(
            "flex min-w-0 items-center gap-inline-sm",
            failed ? "text-destructive" : "text-foreground"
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
            <Loader2
              aria-hidden
              className="size-4 shrink-0 animate-spin motion-reduce:animate-none"
            />
          ) : null}
          {session.phase === "playing" ? (
            <AudioLines aria-hidden className="size-4 shrink-0 text-foreground/80" />
          ) : null}
          <span className="min-w-0">{text}</span>
        </motion.p>
      </AnimatePresence>
    </div>
  );
}

function BarButton({
  label,
  title,
  icon,
  primary,
  quiet,
  clear,
  disabled,
  keyShortcut,
  onClick,
}: {
  label: string;
  title?: string;
  icon: React.ReactNode;
  primary?: boolean;
  /** Text-only, for a secondary action beside the primary one (Clear). */
  quiet?: boolean;
  /** Destroys the draft: focus is never moved here automatically. */
  clear?: boolean;
  disabled?: boolean;
  keyShortcut?: string;
  onClick: () => void;
}) {
  return (
    <button
      aria-keyshortcuts={keyShortcut}
      data-clear={clear ? "" : undefined}
      data-primary={primary ? "" : undefined}
      className={cn(
        "organic-focus organic-lumen-interactive flex min-h-11 items-center justify-center gap-inline-sm rounded-full text-sm font-medium whitespace-nowrap transition-opacity disabled:cursor-not-allowed disabled:opacity-45 motion-reduce:transition-none sm:text-base",
        primary
          ? "bg-foreground px-inset-md text-background shadow-md shadow-foreground/15 sm:px-inset-lg"
          : quiet
            ? "px-inset-md text-foreground/80"
            : "bg-foreground/10 px-inset-md text-foreground sm:px-inset-lg"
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
