"use client";

import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** Hidden streaming sink for the glass playback bar. */
export function ttsDockAudioSurfaceClass(show: boolean) {
  return cn(
    "box-border bg-transparent",
    show ? "sr-only" : "pointer-events-none absolute h-px w-px opacity-0"
  );
}

/** Visible native `<audio controls>` surface (anatomy / legacy demos only). */
export function ttsDockNativeAudioSurfaceClass(show: boolean) {
  return cn(
    "box-border bg-transparent",
    show ? "h-auto min-h-0 w-full max-w-full shrink" : "h-px w-px min-h-0"
  );
}

type TTSDockLayoutProps = {
  show: boolean;
  /** Page shell: docked to bottom of `relative` column. Inline: centered block for demos. */
  variant: "pageBottom" | "inline";
  /** Hidden `<audio>` sink (streaming ref or static `src`). */
  audio: ReactNode;
  /** Custom transport chrome (preferred) or a trailing control. */
  controls?: ReactNode;
  /** @deprecated Prefer `controls`. Kept for the anatomy showcase native player. */
  trailing?: ReactNode;
};

/**
 * Shared positioning for the TTS dock — used by global {@link TTSDockBar} and the showcase player.
 * Glass chrome lives on the playback bar itself so native `<audio controls>` demos stay optional.
 */
export function TTSDockLayout({ show, variant, audio, controls, trailing }: TTSDockLayoutProps) {
  const outer =
    variant === "pageBottom"
      ? cn(
          !show
            ? "sr-only"
            : "absolute inset-x-0 bottom-0 z-200 flex justify-center px-2 pt-0.5 pb-[max(0.125rem,env(safe-area-inset-bottom))]"
        )
      : cn("flex w-full justify-center py-1", !show && "sr-only");

  const chrome = controls ?? trailing;

  return (
    <div className={outer}>
      <div className="flex w-full max-w-2xl items-center justify-center gap-2">
        {audio}
        {show ? chrome : null}
      </div>
    </div>
  );
}
