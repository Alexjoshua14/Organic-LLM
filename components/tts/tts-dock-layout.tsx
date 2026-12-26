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
  /**
   * `composerDrawer` — portals into CoreInput's voice-drawer slot (reserves strip space, never
   * covers the composer). `pageBottom` — fallback when no composer claimed the slot.
   * `inline` — centered block for demos.
   */
  variant: "composerDrawer" | "pageBottom" | "inline";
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
    variant === "composerDrawer"
      ? cn(
          "pointer-events-none flex w-full justify-center",
          !show && "sr-only",
          show && "pointer-events-auto"
        )
      : variant === "pageBottom"
        ? cn(
            !show
              ? "sr-only"
              : // Fallback only when no CoreInput drawer claim; primary path is composerDrawer.
                "absolute inset-x-0 bottom-0 z-200 flex justify-center px-inset-sm pb-stack-xs"
          )
        : cn("flex w-full justify-center py-stack-xs", !show && "sr-only");

  const chrome = controls ?? trailing;

  return (
    <div className={outer} data-tts-dock-variant={variant}>
      <div
        className={cn(
          "flex w-full items-center justify-center gap-inline-sm",
          variant === "composerDrawer" ? "max-w-none" : "max-w-2xl"
        )}
      >
        {audio}
        {show ? chrome : null}
      </div>
    </div>
  );
}
