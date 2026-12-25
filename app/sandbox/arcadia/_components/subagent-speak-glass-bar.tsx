"use client";

import type { ArcadiaSpeakSessionPhase } from "@/lib/arcadia/multitask/speak-session";

import { AudioLines, Mic, PhoneOff, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";

import {
  SPEAK_BAR_CROSSFADE_MS,
  SPEAK_BAR_EASE,
  SPEAK_BAR_ENTER_MS,
  SPEAK_BAR_EXIT_MS,
} from "./subagent-speak-bar-timing";

import { VoiceBarSurface } from "@/components/voice/voice-bar-surface";
import { VoiceElapsed } from "@/components/voice/voice-elapsed";
import { VOICE_BAR_HEIGHT_PX } from "@/components/voice/voice-live-bar-timing";
import { VoiceWaveform } from "@/components/voice/voice-waveform";
import { cn } from "@/lib/utils";

type SubagentSpeakGlassBarProps = {
  agentName: string;
  phase: ArcadiaSpeakSessionPhase;
  voicePhase: "idle" | "listening" | "thinking" | "speaking";
  startedAt: number | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  disabled?: boolean;
  /** Stretch to the parent's height instead of the fixed bar height. */
  fillHeight?: boolean;
  /**
   * Idle-timer pause (mic off). Opt-in so Current cards stay unchanged until they pass it.
   * See docs/design/subagent-card-lab.md.
   */
  paused?: boolean;
  /** Last resume attempt failed while paused. */
  resumeError?: string | null;
  /** Connect / session error while this bar owns the call. */
  error?: string | null;
  onSpeakTo: () => void;
  onEnd: () => void;
  onResume?: () => void;
};

/**
 * Quiet FluidGlass Speak control that morphs in place into the live voice bar.
 * Same shell for idle → connecting → live; handoff exits this bar faster than the next enters.
 * Shared by Current and Next cards: new Next-only behaviour goes behind an opt-in prop (see
 * `fillHeight`, `paused`) so Current is unchanged until promotion. See docs/design/subagent-card-lab.md.
 */
export function SubagentSpeakGlassBar({
  agentName,
  phase,
  voicePhase,
  startedAt,
  localStream,
  remoteStream,
  disabled,
  fillHeight,
  paused = false,
  resumeError = null,
  error = null,
  onSpeakTo,
  onEnd,
  onResume,
}: SubagentSpeakGlassBarProps) {
  const reduceMotion = useReducedMotion();
  const resting = paused && phase !== "closing";
  const active = !resting && (phase === "connecting" || phase === "live" || phase === "closing");
  const enter = reduceMotion ? 0 : SPEAK_BAR_ENTER_MS / 1000;
  const exit = reduceMotion ? 0 : SPEAK_BAR_EXIT_MS / 1000;
  const cross = reduceMotion ? 0 : SPEAK_BAR_CROSSFADE_MS / 1000;
  /** Idle/closing chrome, unless a paused call still owns this bar. */
  const showIdleButton = !resting && (phase === "idle" || phase === "closing");

  return (
    <motion.div
      animate={{
        opacity: phase === "closing" ? 0.55 : 1,
        scale: phase === "closing" && !reduceMotion ? 0.98 : 1,
      }}
      className={cn("relative w-full overflow-hidden rounded-xl", fillHeight && "h-full")}
      data-speak-glass-bar=""
      data-speak-phase={resting ? "paused" : phase}
      data-speak-target={agentName}
      style={fillHeight ? undefined : { height: VOICE_BAR_HEIGHT_PX }}
      transition={{ duration: exit, ease: SPEAK_BAR_EASE }}
    >
      <VoiceBarSurface glass={!resting} />

      <AnimatePresence initial={false} mode="wait">
        {showIdleButton ? (
          <motion.button
            key="idle"
            animate={{ opacity: 1 }}
            aria-label={`Speak to ${agentName}`}
            className={cn(
              fillHeight
                ? "absolute inset-0 flex cursor-pointer select-none items-center justify-center"
                : "relative flex size-full cursor-pointer select-none items-center justify-center px-3",
              "text-xs font-medium text-foreground/85",
              "organic-lumen-interactive organic-focus transition-[color,opacity] duration-200 ease-out motion-reduce:transition-none",
              "hover:text-foreground",
              "disabled:pointer-events-none disabled:opacity-40"
            )}
            disabled={disabled || phase === "closing"}
            exit={{ opacity: 0 }}
            initial={{ opacity: reduceMotion ? 1 : 0 }}
            title={`Speak to ${agentName}`}
            transition={{ duration: phase === "closing" ? exit : enter, ease: SPEAK_BAR_EASE }}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSpeakTo();
            }}
          >
            <AudioLines
              aria-hidden
              className={cn("size-5", fillHeight ? "opacity-60" : "opacity-80")}
            />
          </motion.button>
        ) : (
          <motion.div
            key="live"
            animate={{ opacity: 1 }}
            aria-live="polite"
            className="relative flex size-full items-center gap-2.5 px-3"
            exit={{ opacity: 0 }}
            initial={{ opacity: reduceMotion ? 1 : 0 }}
            role="status"
            transition={{ duration: cross, ease: SPEAK_BAR_EASE }}
          >
            <span className="sr-only">
              {error
                ? `Voice error with ${agentName}: ${error}`
                : resting
                  ? `Voice paused with ${agentName} — microphone off`
                  : phase === "connecting"
                    ? `Connecting to ${agentName}`
                    : `Live voice with ${agentName}`}
            </span>
            <span
              aria-hidden
              className={cn(
                "relative size-1.5 shrink-0 rounded-full transition-colors duration-300",
                error || resting
                  ? "bg-muted-foreground/50"
                  : phase === "connecting"
                    ? "bg-muted-foreground"
                    : "bg-lumen",
                !resting && !error && voicePhase === "speaking" && "bg-accent"
              )}
            />
            {error ? (
              <p className="relative min-w-0 flex-1 truncate text-2xs text-muted-foreground">
                {error}
              </p>
            ) : resting ? (
              <p className="relative min-w-0 flex-1 truncate text-2xs text-muted-foreground">
                {resumeError ? "Couldn’t resume" : "Paused · mic off"}
              </p>
            ) : (
              <div className="relative min-w-0 flex-1 self-stretch text-foreground/70">
                {active ? (
                  <VoiceWaveform
                    localStream={localStream}
                    paused={phase === "connecting"}
                    remoteStream={remoteStream}
                  />
                ) : null}
              </div>
            )}
            {startedAt !== null && phase === "live" && !resting && !error ? (
              <VoiceElapsed className="relative shrink-0 text-2xs" startedAt={startedAt} />
            ) : !error && !resting ? (
              <span className="relative shrink-0 text-[10px] text-muted-foreground">
                {phase === "connecting" ? "Connecting…" : agentName}
              </span>
            ) : null}
            {resting && onResume ? (
              <button
                aria-label={`Resume voice with ${agentName}`}
                className="relative flex shrink-0 cursor-pointer items-center gap-1 rounded-full px-2 py-0.5 text-2xs text-foreground organic-lumen-interactive organic-focus transition-colors hover:text-lumen"
                title={resumeError ?? "Resume voice session"}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onResume();
                }}
              >
                <Mic className="size-3.5" />
                Resume
              </button>
            ) : null}
            <button
              aria-label="End voice session"
              className="relative shrink-0 cursor-pointer rounded-full p-1 text-muted-foreground organic-lumen-interactive organic-focus transition-[color,opacity] duration-200 ease-out hover:text-foreground motion-reduce:transition-none"
              title="End voice session"
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onEnd();
              }}
            >
              {resting ? <X className="size-3.5" /> : <PhoneOff className="size-3.5" />}
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
