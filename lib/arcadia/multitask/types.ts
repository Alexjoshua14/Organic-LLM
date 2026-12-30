import type { Activity } from "./activity";
import type { SpeakRealtimeVoice } from "@/lib/schemas/speak-realtime-voice";

export type ArcadiaSubagentStatus = "idle" | "working" | "blocked" | "done";

export type ArcadiaSubagentMilestone = {
  id: string;
  label: string;
  at: number;
};

/**
 * Client model for the Arcadia multitask shell.
 *
 * Roster identities are fixture slots; status/progress come from live worker runs
 * (awareness events). Speak still seeds from this model when a session is open.
 */
export type ArcadiaSubagent = {
  id: string;
  name: string;
  role: string;
  /** One-line character framing shown in the condensed card. */
  blurb: string;
  goal: string;
  /** Hashed starting context, retained when assignments and live progress change. */
  readonly activitySeed?: string;
  /** Latest progress narrative the Speak session should know. */
  progress: string;
  /** Percent 0–100 for the condensed meter; narrative is in `progress`. */
  progressPct: number;
  status: ArcadiaSubagentStatus;
  /** Timestamp of the latest live status, for the board's recent-activity grace period. */
  statusAt?: number;
  milestones: ArcadiaSubagentMilestone[];
  /** Stable OpenAI Realtime voice id for this agent. */
  voiceId: SpeakRealtimeVoice;
  /**
   * Optional identity image URL (non-human portrait slot). Other work may populate this;
   * the card keeps the slot even when empty.
   */
  identityImageUrl?: string | null;
  /** The subagent's own thread once the orchestrator has assigned it work (COA-251). */
  threadId?: string | null;
  /** Assignment whose live status is represented; prevents relabeling older dispatches. */
  latestGoalId?: string | null;
  calls?: Activity["calls"];
  earlierCalls?: number;
  /** Model recorded for the latest assignment or reply, never inferred from composer defaults. */
  modelId?: string | null;
  /** What stopped the latest run, as the end of "Stopped because …". Null when it finished. */
  stoppedBecause?: string | null;
  /** The latest run left work the user can have it carry on with. */
  resumable?: boolean;
};

export type ArcadiaMultitaskSpeakBinding = {
  agentId: string;
  sessionStartedAt: number;
  /** A roster call stays in the global voice drawer even if its card isn't visible. */
  fromRoster?: boolean;
};
