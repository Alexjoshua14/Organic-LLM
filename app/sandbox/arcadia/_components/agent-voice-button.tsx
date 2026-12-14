"use client";

import type { AgentDotState } from "@/components/agents/agent-dot-grid";
import type { ArcadiaSubagentStatus } from "@/lib/arcadia/multitask/types";
import type { KeyboardEvent } from "react";

import { OrganicAgentMark } from "@/components/agents/organic-agent-mark";
import { cn } from "@/lib/utils";

/** What one agent's voice line is doing, as its mark shows it. */
export type AgentVoiceState = "idle" | "connecting" | "live" | "speaking" | "paused" | "error";

const LABEL: Record<AgentVoiceState, (name: string) => string> = {
  idle: (name) => `Start voice with ${name}`,
  connecting: (name) => `End voice with ${name}`,
  live: (name) => `End voice with ${name}`,
  speaking: (name) => `End voice with ${name}`,
  paused: (name) => `Turn mic on for ${name}`,
  error: (name) => `Retry voice with ${name}`,
};

const REST_MARK: Record<ArcadiaSubagentStatus, AgentDotState> = {
  idle: "idle",
  working: "working",
  blocked: "blocked",
  done: "complete",
};

function markState(voice: AgentVoiceState, status: ArcadiaSubagentStatus): AgentDotState {
  if (voice === "speaking") return "working";
  if (voice === "connecting" || voice === "live") return "waiting";
  if (voice === "error") return "blocked";

  return REST_MARK[status];
}

/**
 * Map the shared Realtime session onto one roster slot. Only the live owner leaves idle;
 * pause (mic off / privacy) and connect errors stay on that same line.
 */
export function resolveAgentVoiceState(args: {
  agentId: string;
  liveAgentId: string | null;
  voiceConnecting: boolean;
  voiceConnected: boolean;
  voicePaused: boolean;
  voiceError: string | null;
  voicePhase: string;
}): AgentVoiceState {
  if (args.liveAgentId !== args.agentId) return "idle";
  if (args.voicePaused) return "paused";
  if (args.voiceError && !args.voiceConnected && !args.voiceConnecting) return "error";
  if (args.voiceConnected && args.voicePhase === "speaking") return "speaking";
  if (args.voiceConnected) return "live";

  return "connecting";
}

/** Click action for one mark: start/retry, resume from privacy pause, or end the one live line. */
export function agentVoiceToggleAction(state: AgentVoiceState): "start" | "resume" | "end" {
  if (state === "paused") return "resume";
  if (state === "connecting" || state === "live" || state === "speaking") return "end";

  return "start";
}

// A stable tint behind the shared glass distinguishes the specialists at a glance.
// Names and the accessible action remain visible without colour.
const agentSurface: Record<string, string> = {
  "agent-researcher": "bg-chart-2/20",
  "agent-coder": "bg-chart-3/20",
  "agent-planner": "bg-chart-1/20",
  "agent-writer": "bg-chart-4/20",
  "agent-critic": "bg-chart-5/20",
};

type AgentVoiceButtonProps = {
  agentId: string;
  name: string;
  /** Stable identity seed, shared with the agent's board card. */
  seed: string;
  status: ArcadiaSubagentStatus;
  voice: AgentVoiceState;
  disabled?: boolean;
  onClick: () => void;
  onKeyDown?: (event: KeyboardEvent<HTMLButtonElement>) => void;
};

/**
 * An agent's own OrganicAgent as its voice button. The click is the only thing that opens the
 * microphone.
 */
export function AgentVoiceButton({
  agentId,
  name,
  seed,
  status,
  voice,
  disabled,
  onClick,
  onKeyDown,
}: AgentVoiceButtonProps) {
  const label = LABEL[voice](name);
  const live = voice === "connecting" || voice === "live" || voice === "speaking";

  return (
    <button
      aria-label={label}
      className={cn(
        "shrink-0 cursor-pointer rounded-xl p-1 organic-focus organic-lumen-interactive",
        "transition-colors duration-200 ease-out motion-reduce:transition-none",
        "disabled:pointer-events-none disabled:opacity-40",
        live && "bg-background-secondary"
      )}
      data-agent-voice={voice}
      disabled={disabled}
      title={label}
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      onKeyDown={onKeyDown}
    >
      <OrganicAgentMark
        className={cn("size-14 rounded-xl", agentSurface[agentId])}
        seed={seed}
        state={markState(voice, status)}
      />
    </button>
  );
}
