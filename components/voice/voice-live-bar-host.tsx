"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";

import { VoiceLiveBar } from "./voice-live-bar";
import { useVoiceSession } from "./voice-session-provider";

import { MediaBarPresence } from "@/components/media-bar/media-bar-presence";
import { MEDIA_BAR_PAGE_POSITION } from "@/components/media-bar/media-bar-shell";
import { cn } from "@/lib/utils";

/** The "Sees:" chip is a debugging aid until the private-thread decisions settle what users see. */
const SHOW_SEES_CHIP = process.env.NODE_ENV === "development";

/**
 * Places the live bar.
 *
 * Where CoreInput is mounted it claims the container (see `setBarContainer`) and the bar renders
 * as a drawer tucked behind the composer's top edge, sliding up into view. Where CoreInput is
 * absent — Arcadia, Strata, rabbit holes — it renders into the page-area anchor inside `<main>`
 * (`VoiceLiveBarPageAnchor`), because "the mic is open" must not be a fact that some routes
 * forget to mention. The viewport anchor is only a last resort if neither is mounted.
 *
 * The slide-out illusion is a z-order trick, not a clip: `MediaBarPresence` starts the bar down by
 * its own height, behind the composer, and raises it. No `overflow: hidden` is involved, so the
 * glass shadow is never cut off.
 */
export function VoiceLiveBarHost({
  container,
  pageAnchor,
}: {
  container: HTMLElement | null;
  pageAnchor: HTMLElement | null;
}) {
  const {
    connected,
    connecting,
    paused,
    error,
    phase,
    startedAt,
    localStream,
    remoteStream,
    disconnect,
    resume,
    screenContext,
    personaTurn,
  } = useVoiceSession();
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  if (!mounted) return null;

  // Paused keeps the bar: it is where "resume" lives. See `lib/speak/voice-idle.ts`.
  const visible = connected || connecting || paused;

  const bar = (
    <MediaBarPresence show={visible}>
      <VoiceLiveBar
        attached={Boolean(container)}
        connecting={connecting}
        localStream={localStream}
        paused={paused}
        personaTurn={personaTurn}
        phase={phase}
        remoteStream={remoteStream}
        resumeError={paused ? error : null}
        sees={SHOW_SEES_CHIP ? screenContext : undefined}
        startedAt={startedAt}
        onEnd={disconnect}
        onResume={resume}
      />
    </MediaBarPresence>
  );

  if (container) return createPortal(bar, container);
  if (pageAnchor) return createPortal(bar, pageAnchor);

  return createPortal(
    <div className={cn(MEDIA_BAR_PAGE_POSITION, "pointer-events-none fixed z-40")}>{bar}</div>,
    document.body
  );
}
