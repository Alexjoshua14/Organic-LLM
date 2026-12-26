"use client";

import { useCallback } from "react";

import { useVoiceSessionOptional } from "./voice-session-provider";

import { useTTSOptional } from "@/lib/context/tts-context";

/**
 * Claims CoreInput as the live bar's home — and the read-aloud player's, when the mic is idle.
 *
 * While this is mounted the bar renders here — a drawer above the composer, its lower edge
 * tucked behind the composer's top so it reads as having slid out from underneath. Unmounting
 * releases the claim and the bar falls back to its fixed anchor, so routes without a composer
 * still show that the mic is open.
 *
 * Read-aloud reuses the same node so it reserves strip space and never covers the composer.
 * Live voice chrome wins when a call is up; TTS never requests the microphone.
 *
 * `bottom-full -mb-2` is the tuck: 8px of the bar sits behind the composer's rounded
 * top edge, which is what sells the drawer rather than a floating pill.
 */
export function CoreInputVoiceDrawerSlot({
  includePending = false,
  inline = false,
}: {
  includePending?: boolean;
  /**
   * Sit in flow as a flexible cell of a row (CoreInput's strip, beside the steer tab) instead of
   * floating absolutely above the composer. The bar slides in just the same.
   */
  inline?: boolean;
}) {
  const session = useVoiceSessionOptional();
  const tts = useTTSOptional();
  const setBarContainer = session?.setBarContainer;
  const setDockContainer = tts?.setDockContainer;

  // Callback ref claims synchronously on mount so the absolute pageBottom TTS fallback never
  // paints over CoreInput while a useEffect claim is still pending.
  const claimNode = useCallback(
    (node: HTMLDivElement | null) => {
      setBarContainer?.(node);
      setDockContainer?.(node);
    },
    [setBarContainer, setDockContainer]
  );

  const voiceVisible = Boolean(
    session?.connected || (includePending && (session?.connecting || session?.paused))
  );
  const ttsVisible = Boolean(tts && (tts.currentText !== null || tts.status !== "ready"));

  // Only live voice is tucked behind the shell. Transport targets need the full height.
  const readAloud = ttsVisible && !voiceVisible;

  return (
    <div
      ref={claimNode}
      aria-hidden={voiceVisible || ttsVisible ? undefined : true}
      className={
        readAloud
          ? inline
            ? "pointer-events-none relative flex min-w-0 flex-1 justify-center pb-2"
            : "pointer-events-none relative flex w-full min-w-0 justify-center px-2 pb-1"
          : inline
            ? "pointer-events-none relative flex min-w-0 flex-1 justify-center"
            : "pointer-events-none absolute inset-x-2 bottom-full -mb-2 z-30 flex justify-center"
      }
      data-core-input-media-drawer=""
    />
  );
}
