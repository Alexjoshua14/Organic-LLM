"use client";

import type { BackgroundControl } from "@/lib/speak/background-listening";

import { AudioLines, Ear, MicOff, Radio } from "lucide-react";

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
  const { state, muted, setMuted, toggle } = control;
  const active = state !== "off";
  const busy = state === "starting" || state === "returning";
  const Icon = state === "sending" ? Radio : active ? Ear : AudioLines;
  const hint = active
    ? "Return to live microphone"
    : "Listen for a wake phrase on this device. Voice minutes still count.";

  if (compact && muted) {
    return (
      <button
        aria-label="Unmute microphone"
        className="organic-focus relative flex h-full shrink-0 items-center gap-1 rounded-full px-2 text-2xs text-foreground"
        type="button"
        onClick={() => setMuted(false)}
      >
        <MicOff aria-hidden className="size-3.5" />
        Muted
      </button>
    );
  }

  return (
    <button
      aria-label="Background listening"
      aria-pressed={active}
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
      {compact || busy ? LABELS[state] : active ? "Return to live mic" : "Listen in background"}
    </button>
  );
}
