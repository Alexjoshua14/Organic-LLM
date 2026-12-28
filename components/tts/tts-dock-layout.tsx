"use client";

import type { ReactNode } from "react";

import { MediaBarPresence } from "@/components/media-bar/media-bar-presence";
import { MEDIA_BAR_PAGE_POSITION } from "@/components/media-bar/media-bar-shell";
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
  /** Live voice owns the drawer: take the chrome down at once instead of sliding it away. */
  preempted?: boolean;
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
 * The shell lives on the playback bar itself so native `<audio controls>` demos stay optional.
 */
export function TTSDockLayout({
  show,
  preempted = false,
  variant,
  audio,
  controls,
  trailing,
}: TTSDockLayoutProps) {
  const outer =
    variant === "composerDrawer"
      ? // Shares the drawer's one grid cell with the live bar, so the two are never side by side.
        "pointer-events-none col-start-1 row-start-1 min-w-0"
      : variant === "pageBottom"
        ? // Fallback only when no CoreInput drawer claim; primary path is composerDrawer.
          cn(MEDIA_BAR_PAGE_POSITION, "pointer-events-none absolute z-200")
        : cn("flex w-full justify-center py-stack-xs", !show && "sr-only");

  const chrome = controls ?? trailing;

  if (variant !== "inline") {
    return (
      <div className={outer} data-tts-dock-variant={variant}>
        {audio}
        {/* Not an exit when live voice takes over: its bar must never share the drawer. */}
        {preempted ? null : <MediaBarPresence show={show}>{chrome}</MediaBarPresence>}
      </div>
    );
  }

  return (
    <div className={outer} data-tts-dock-variant={variant}>
      <div className="flex w-full max-w-2xl items-center justify-center gap-inline-sm">
        {audio}
        {show ? chrome : null}
      </div>
    </div>
  );
}
