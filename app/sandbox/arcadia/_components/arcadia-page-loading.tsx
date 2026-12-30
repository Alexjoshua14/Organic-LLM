"use client";

import { useMemo } from "react";

import {
  useMultitaskComposerSlot,
  useMultitaskConversationHidden,
} from "./multitask-composer-slot";
import { useArcadiaMultitaskOptional } from "./multitask-context";

import { ChatPageLoading } from "@/components/chat/chat-page-loading";
import { useHydrated } from "@/hooks/use-hydrated";
import { getSettings } from "@/lib/user-settings";

/** Keep the existing board and its condensed swipe row in place during a thread switch. */
export function ArcadiaPageLoading({ markPerf = true }: { markPerf?: boolean }) {
  const board = useArcadiaMultitaskOptional();
  const slot = useMultitaskComposerSlot();
  const hidden = useMultitaskConversationHidden();
  const hydrated = useHydrated();
  const initialClassic = board?.initialClassicComposer;
  const classic = useMemo(
    () => (hydrated ? getSettings().classicArcadiaComposer : initialClassic),
    [hydrated, initialClassic]
  );

  return (
    <ChatPageLoading
      compact={!classic}
      composerSlot={slot}
      conversationHidden={hidden}
      framed={false}
      markPerf={markPerf}
      surface="arcadia"
    />
  );
}
