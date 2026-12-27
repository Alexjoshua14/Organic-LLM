"use client";

import type { PersonaVoiceTurn } from "@/hooks/use-realtime-voice";
import type { VoiceScreenContextSnapshot } from "@/lib/speak/screen-context-delivery";

import { Mic, PhoneOff, X } from "lucide-react";

import { VoiceBarSurface } from "./voice-bar-surface";
import { VoiceElapsed } from "./voice-elapsed";
import { VOICE_BAR_HEIGHT_PX } from "./voice-live-bar-timing";
import { VoiceSeesChip } from "./voice-sees-chip";
import { VoiceWaveform } from "./voice-waveform";

import { PersonaSpark } from "@/components/personas/persona-spark";
import { MEDIA_BAR_CONTROL, MediaBarShell } from "@/components/media-bar/media-bar-shell";
import { cn } from "@/lib/utils";

export type VoiceLiveBarProps = {
  phase: "idle" | "listening" | "thinking" | "speaking";
  connecting: boolean;
  startedAt: number | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  onEnd: () => void;
  /** The call ended itself after a quiet stretch: mic off, nothing live, `onResume` reconnects. */
  paused?: boolean;
  /** Last resume attempt failed, so the bar should not claim to be merely paused. */
  resumeError?: string | null;
  onResume?: () => void;
  /**
   * Dev only: what the model was last told about the screen. `undefined` hides the chip — the host
   * passes it only in development; `null` shows "nothing yet".
   */
  sees?: VoiceScreenContextSnapshot | null;
  /**
   * Persona calls: the receipt for the latest utterance. A held turn produces no audio, so the
   * bar — visible on every page — shows that it was heard.
   */
  personaTurn?: PersonaVoiceTurn | null;
  /** Tucked behind the composer below it; see `MediaBarShell`. */
  attached?: boolean;
};

const PERSONA_SPARK_STATE = {
  listening: "listening",
  heard: "idle",
  deciding: "deciding",
  responding: "speaking",
  held: "idle",
} as const;

const PHASE_LABEL: Record<VoiceLiveBarProps["phase"], string> = {
  idle: "Voice is on",
  listening: "Listening",
  thinking: "Thinking",
  speaking: "Speaking",
};

/**
 * The always-visible proof that a microphone is live.
 *
 * This is the only thing on screen telling the user their mic is open while they are three pages
 * away from `/speak`, so it is never subtle and never dismissible — ending the call is the only
 * way to remove it.
 *
 * **Paused** is the one state where the mic is *not* open: the idle timer ended the call
 * (`lib/speak/voice-idle.ts`). The bar stays so resuming is one tap, but it must not read as live
 * — no waveform, no lumen, no FluidGlass — and it says "mic off" in words.
 *
 * Shape, height and controls come from `MediaBarShell`, shared with the read-aloud player. The
 * background is FluidGlass alone, refracting the page's real LiquidChrome behind it; the
 * waveform, clock and controls sit on top. `VoiceBarSurface` holds a CSS glass fallback only while
 * the renderer loads or if it cannot run — see `voice-bar-surface.tsx`.
 */
export function VoiceLiveBar({
  phase,
  connecting,
  startedAt,
  localStream,
  remoteStream,
  onEnd,
  paused = false,
  resumeError = null,
  onResume,
  sees,
  personaTurn = null,
  attached = false,
}: VoiceLiveBarProps) {
  // A resume in flight looks like any other connect; paused is only the resting state.
  const resting = paused && !connecting;

  return (
    <MediaBarShell
      aria-live="polite"
      attached={attached}
      className="@container/live"
      contentClassName="gap-inline-sm pl-inset-lg @3xs/live:gap-inline-md"
      data-voice-live-bar=""
      data-voice-paused={resting ? "" : undefined}
      role="status"
      // Paused drops FluidGlass — nothing is live, so its render loop has no reason to run. Keyed
      // so resuming remounts it from `loading` instead of trusting a stale `ready` and uncovering
      // the bar before the new canvas has drawn.
      surface={<VoiceBarSurface key={resting ? "paused" : "live"} glass={!resting} />}
    >
      {/* Screen-reader summary; the waveform and glow carry this visually. */}
      <span className="sr-only">
        {connecting
          ? "Connecting voice session"
          : resting
            ? "Voice paused — microphone off"
            : `${PHASE_LABEL[phase]} — voice session active`}
      </span>

      <span
        aria-hidden="true"
        className={cn(
          "relative size-1.5 shrink-0 rounded-full transition-colors duration-300",
          resting ? "bg-muted-foreground/50" : connecting ? "bg-muted-foreground" : "bg-lumen",
          !resting && phase === "speaking" && "bg-accent"
        )}
      />

      {resting ? (
        // Wraps rather than truncates: "mic off" must stay readable beside the steer tab.
        <p className="relative min-w-0 flex-1 text-xs leading-tight text-muted-foreground">
          {resumeError ? "Couldn’t resume" : "Paused · mic off"}
        </p>
      ) : (
        /*
          The fixed height is load-bearing: the SVG sizes itself with `h-full`, which is indefinite
          against an auto-height flex child and collapses the ribbon. It is the height the ribbon's
          geometry is drawn for, so its curves keep their shape.
        */
        <div
          className="relative min-w-0 flex-1 text-foreground/70"
          style={{ height: VOICE_BAR_HEIGHT_PX }}
        >
          <VoiceWaveform
            localStream={localStream}
            paused={connecting}
            remoteStream={remoteStream}
          />
        </div>
      )}

      {sees !== undefined && !resting && !connecting ? <VoiceSeesChip context={sees} /> : null}

      {personaTurn && !resting && !connecting ? (
        <span className="relative flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground">
          <PersonaSpark
            pulseKey={
              personaTurn.state === "heard" || personaTurn.state === "held" ? personaTurn.at : null
            }
            size={16}
            state={PERSONA_SPARK_STATE[personaTurn.state]}
          />
          {personaTurn.state === "listening" ? null : personaTurn.label}
        </span>
      ) : null}

      {startedAt !== null && !resting ? (
        <VoiceElapsed className="relative shrink-0 text-xs" startedAt={startedAt} />
      ) : null}

      <div className="flex shrink-0 items-center">
        {resting ? (
          <button
            aria-label="Resume voice session"
            className={cn(MEDIA_BAR_CONTROL, "px-inset-sm text-xs font-medium")}
            title={resumeError ?? "Resume voice session"}
            type="button"
            onClick={onResume}
          >
            <Mic aria-hidden className="hidden size-4 @3xs/live:block" />
            Resume
          </button>
        ) : null}

        <button
          aria-label="End voice session"
          className={cn(MEDIA_BAR_CONTROL, "transition-colors hover:text-rose-400")}
          title="End voice session"
          type="button"
          onClick={onEnd}
        >
          {resting ? (
            <X aria-hidden className="size-4" />
          ) : (
            <PhoneOff aria-hidden className="size-4" />
          )}
        </button>
      </div>
    </MediaBarShell>
  );
}
