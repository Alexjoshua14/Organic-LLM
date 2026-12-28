"use client";

import { useCallback } from "react";

import { useVoiceSessionOptional } from "./voice-session-provider";

import { useTTSOptional } from "@/lib/context/tts-context";
import { cn } from "@/lib/utils";

export type CoreInputVoiceDrawerSlotProps = {
  /**
   * @deprecated No effect. The slot no longer hides a connecting or paused bar from assistive
   * tech, so callers have nothing to opt into. Kept until CoreInput stops passing it.
   */
  includePending?: boolean;
  /**
   * Sit as a flexible cell of a row (CoreInput's strip, beside the steer tab, which does its own
   * tuck) instead of taking the composer's full width.
   */
  inline?: boolean;
};

/**
 * Claims CoreInput as the live bar's home — and the read-aloud player's, when the mic is idle.
 *
 * While this is mounted the bar renders here — a drawer above the composer, its lower edge
 * tucked behind the composer's top so it reads as having slid out from underneath. Unmounting
 * releases the claim and the bar falls back to its fixed anchor, so routes without a composer
 * still show that the mic is open.
 *
 * Both bars take the same place in flow, so neither covers the thread and one replacing the other
 * moves nothing. The tuck follows the bar actually in the slot (`data-media-bar-shell`), not
 * playback or call state, so it holds until a leaving bar is gone. Live voice chrome wins when a
 * call is up; TTS never requests the microphone.
 */
export function CoreInputVoiceDrawerSlot({ inline = false }: CoreInputVoiceDrawerSlotProps) {
  const setBarContainer = useVoiceSessionOptional()?.setBarContainer;
  const setDockContainer = useTTSOptional()?.setDockContainer;

  // Callback ref claims synchronously on mount so the absolute pageBottom TTS fallback never
  // paints over CoreInput while a useEffect claim is still pending.
  const claimNode = useCallback(
    (node: HTMLDivElement | null) => {
      setBarContainer?.(node);
      setDockContainer?.(node);
    },
    [setBarContainer, setDockContainer]
  );

  return (
    <div
      ref={claimNode}
      className={cn(
        "pointer-events-none relative z-0 grid min-w-0 items-end organic-focus",
        inline ? "flex-1" : "w-full px-inset-sm has-data-media-bar-shell:-mb-stack-sm"
      )}
      data-core-input-media-drawer=""
      // Holds focus when live voice replaces a read-aloud player that had it.
      tabIndex={-1}
    />
  );
}
