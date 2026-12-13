"use client";

import type { ArcadiaSpeakSessionPhase } from "@/lib/arcadia/multitask/speak-session";
import type { LiveVoicePhase } from "@/hooks/use-realtime-voice";

import { SubagentSpeakGlassBar } from "./subagent-speak-glass-bar";

import { OrganicAgentMark } from "@/components/agents/organic-agent-mark";
import { cn } from "@/lib/utils";
import {
  ARCADIA_ORCHESTRATOR_SPEAK_ID,
  ARCADIA_ORCHESTRATOR_SPEAK_NAME,
} from "@/lib/arcadia/multitask/orchestrator-speak";

type OrchestratorSpeakControlProps = {
  speakPhase: ArcadiaSpeakSessionPhase;
  voicePhase: LiveVoicePhase;
  startedAt: number | null;
  localStream: MediaStream | null;
  remoteStream: MediaStream | null;
  paused?: boolean;
  resumeError?: string | null;
  error?: string | null;
  speakDisabled?: boolean;
  onSpeakTo: () => void;
  onEndSpeak: () => void;
  onResume?: () => void;
  className?: string;
};

/**
 * Easy-to-find "Speak with orchestrator" control for the multiagent dashboard.
 * Reuses the shared Speak glass bar and a distinct OrganicAgent seed for presence.
 */
export function OrchestratorSpeakControl({
  speakPhase,
  voicePhase,
  startedAt,
  localStream,
  remoteStream,
  paused,
  resumeError,
  error,
  speakDisabled,
  onSpeakTo,
  onEndSpeak,
  onResume,
  className,
}: OrchestratorSpeakControlProps) {
  const live = speakPhase === "live" || speakPhase === "connecting" || Boolean(paused);
  const markState = live && voicePhase === "speaking" ? "working" : live ? "waiting" : "idle";

  return (
    <div
      className={cn(
        "flex min-w-0 items-center gap-inline-sm rounded-xl border border-border/40 bg-background/20 p-inset-sm",
        className
      )}
      data-orchestrator-speak=""
      data-speak-active={live ? "" : undefined}
    >
      <OrganicAgentMark
        className="size-10 shrink-0"
        label={`${ARCADIA_ORCHESTRATOR_SPEAK_NAME} presence`}
        seed={ARCADIA_ORCHESTRATOR_SPEAK_ID}
        state={markState}
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-medium text-foreground">
          {live ? `Voice · ${ARCADIA_ORCHESTRATOR_SPEAK_NAME}` : "Speak with orchestrator"}
        </p>
        <p className="truncate text-2xs text-muted-foreground">
          {error
            ? "Reconnect or end the call"
            : paused
              ? "Mic off — resume anytime"
              : live
                ? "Live on this thread"
                : "Two-way realtime on this thread"}
        </p>
      </div>
      <div className="w-28 shrink-0 self-stretch sm:w-32">
        <SubagentSpeakGlassBar
          agentName={ARCADIA_ORCHESTRATOR_SPEAK_NAME}
          disabled={speakDisabled}
          error={error}
          fillHeight
          localStream={localStream}
          paused={paused}
          phase={speakPhase}
          remoteStream={remoteStream}
          resumeError={resumeError}
          startedAt={startedAt}
          voicePhase={voicePhase}
          onEnd={onEndSpeak}
          onResume={onResume}
          onSpeakTo={onSpeakTo}
        />
      </div>
    </div>
  );
}
