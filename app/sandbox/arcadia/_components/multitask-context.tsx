"use client";

/**
 * Thin Arcadia multitask context + hooks.
 *
 * Kept separate from {@link ./multitask-provider} so `/chat` can read the optional hook
 * without pulling board polling, Speak bridges, or the demo roster into its initial module graph.
 */
import type { ArcadiaMultitaskSpeakBinding } from "@/lib/arcadia/multitask/types";
import type { ArcadiaSubagent } from "@/lib/arcadia/multitask/types";
import type {
  ArcadiaMultitaskLayoutMode,
  ArcadiaMultitaskSendTarget,
} from "@/lib/arcadia/multitask/layout-mode";
import type { MultitaskInboundDispatch } from "@/lib/schemas/thought-routing";
import type { WorkerAwarenessEvent } from "@/lib/schemas/subagent-runtime";
import type { UIMessage } from "ai";

import { createContext, useContext } from "react";

export type HeartbeatNoticeListener = (message: UIMessage) => void;

export type ArcadiaMultitaskValue = {
  /** Composer preference for the loading frame and first server paint. */
  initialClassicComposer?: boolean;
  /** Thread on screen — the orchestrator's or one subagent's. */
  threadId: string;
  /** Orchestrator that owns the board; equals `threadId` unless a subagent thread is open. */
  orchestratorThreadId: string;
  /** Set when the open thread is a subagent's own thread. */
  viewingSubagentId: string | null;
  agents: ArcadiaSubagent[];
  hasSubagentThreads: boolean;
  selectedId: string | null;
  selected: ArcadiaSubagent | null;
  speakBinding: ArcadiaMultitaskSpeakBinding | null;
  /** Previous live agent during a brief handoff exit animation. */
  closingSpeakAgentId: string | null;
  /** Agent id owning connecting/live Speak (at most one). */
  liveSpeakAgentId: string | null;
  /** Orchestrator chat panel (Ctrl+Q). */
  chatOpen: boolean;
  setChatOpen: (open: boolean) => void;
  /** Subagent board / thread panel (Ctrl+W). */
  shellOpen: boolean;
  setShellOpen: (open: boolean) => void;
  selectAgent: (id: string | null) => void;
  speakTo: (agentId: string, source?: "card" | "roster") => Promise<void>;
  /** Two-way Realtime voice with the orchestrator in this thread (COA-241). */
  speakToOrchestrator: () => Promise<void>;
  endSpeak: () => void;
  /** Apply live worker awareness from the chat stream onto roster cards. */
  applyAwarenessEvent: (event: WorkerAwarenessEvent) => void;
  /** Adopt assigned goals from orchestrator dispatch onto matching roster slots. */
  applyInboundDispatch: (dispatch: MultitaskInboundDispatch) => void;
  /** Re-read subagent threads now (after a send, or a heartbeat). */
  refreshBoard: () => void;
  /** Jev heartbeat system messages posted into the orchestrator's thread. */
  subscribeHeartbeatNotices: (listener: HeartbeatNoticeListener) => () => void;
  layoutMode: ArcadiaMultitaskLayoutMode;
  multitaskViewEnabled: boolean;
  /** Attempt to flip the per-thread multitask view. No-op / false when streaming. */
  toggleMultitaskView: () => Promise<boolean>;
  toggleBlockedReason: string | null;
  sendTarget: ArcadiaMultitaskSendTarget;
  setSendTarget: (next: ArcadiaMultitaskSendTarget) => void;
};

export const ArcadiaMultitaskContext = createContext<ArcadiaMultitaskValue | null>(null);

export function useArcadiaMultitask(): ArcadiaMultitaskValue {
  const ctx = useContext(ArcadiaMultitaskContext);

  if (!ctx) {
    throw new Error("useArcadiaMultitask must be used within ArcadiaMultitaskProvider");
  }

  return ctx;
}

/** Safe outside Arcadia: returns null when the provider is not mounted (ordinary chat). */
export function useArcadiaMultitaskOptional(): ArcadiaMultitaskValue | null {
  return useContext(ArcadiaMultitaskContext);
}
