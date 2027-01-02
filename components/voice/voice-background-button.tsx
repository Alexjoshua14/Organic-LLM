"use client";

import type { BackgroundControl } from "@/lib/speak/background-listening";

import { AudioLines, Ear, Mic, Radio } from "lucide-react";

import { cn } from "@/lib/utils";

const LABELS = {
  off: "Background",
  starting: "Starting…",
  learning: "Say “Hey Organic”",
  retry: "Repeat “Hey Organic”",
  waiting: "Listening locally",
  sending: "Sending speech",
  returning: "Returning…",
};

export function VoiceBackgroundButton({
  control,
  compact = false,
}: {
  control: BackgroundControl;
  compact?: boolean;
}) {
  const { state, muted, toggle } = control;
  const active = state !== "off";
  const busy = state === "starting" || state === "returning";
  // In the compact bar, the way back to an open mic is its own words, beside the state.
  const liveMic = compact && active && !busy;
  const Icon = liveMic ? Mic : state === "sending" ? Radio : active ? Ear : AudioLines;
  // Returning keeps mute, so a muted call must not be promised a live mic.
  const exit = muted ? "Stop background listening" : "Return to live mic";
  const hint = active
    ? exit
    : "Listen for a wake phrase on this device. Voice minutes still count.";

  const button = (
    <button
      aria-label={liveMic ? "Use live mic, stop background listening" : undefined}
      className={cn(
        "organic-focus organic-lumen-interactive relative inline-flex shrink-0 items-center justify-center rounded-full text-foreground transition-colors disabled:opacity-60",
        compact
          ? "h-full gap-1 px-2 text-2xs"
          : "min-h-11 gap-inline-sm border border-border px-inset-lg text-sm",
        active && "font-medium"
      )}
      disabled={busy || (muted && !active)}
      title={hint}
      type="button"
      onClick={toggle}
    >
      <Icon aria-hidden className={compact ? "size-3.5" : "size-4"} />
      {liveMic
        ? "Use live mic"
        : compact || busy
          ? LABELS[state]
          : active
            ? exit
            : "Listen in background"}
    </button>
  );

  if (!liveMic) return button;

  return (
    <>
      <span className="relative min-w-0 truncate text-2xs text-muted-foreground">
        {LABELS[state]}
      </span>
      {button}
    </>
  );
}
