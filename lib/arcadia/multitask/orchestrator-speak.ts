import type { SpeakSubagentSeed } from "@/lib/schemas/speak-subagent-context";

import { ARCADIA_ROLE_VOICE_PRESETS } from "@/lib/arcadia/multitask/voice-assignment";
import { DEFAULT_SPEAK_REALTIME_VOICE } from "@/lib/schemas/speak-realtime-voice";

/** Reserved Speak binding id for the Arcadia orchestrator (never a subagent roster slot). */
export const ARCADIA_ORCHESTRATOR_SPEAK_ID = "orchestrator";

export const ARCADIA_ORCHESTRATOR_SPEAK_NAME = "Orchestrator";

export function isOrchestratorSpeakId(agentId: string | null | undefined): boolean {
  return (agentId?.trim() ?? "") === ARCADIA_ORCHESTRATOR_SPEAK_ID;
}

export type OrchestratorSpeakSeedArgs = {
  /** Orchestrator thread the voice line is bound to. */
  threadId: string;
  /** Live roster snapshot for orientation; no fake progress. */
  agents: ReadonlyArray<{ name: string; role: string; status: string }>;
};

/**
 * Seed a Realtime session as the Arcadia orchestrator in the current thread.
 * Reuses the subagent Speak mint path with a reserved id and coordinator voice.
 */
export function orchestratorToSpeakSeed(args: OrchestratorSpeakSeedArgs): SpeakSubagentSeed {
  const roster =
    args.agents.length === 0
      ? "No specialists on the board yet."
      : args.agents.map((agent) => `- ${agent.name} (${agent.role}): ${agent.status}`).join("\n");

  const working = args.agents.filter((agent) => agent.status === "working").length;

  return {
    agentId: ARCADIA_ORCHESTRATOR_SPEAK_ID,
    role: "orchestrator",
    name: ARCADIA_ORCHESTRATOR_SPEAK_NAME,
    goal: `Coordinate multiagent work on Arcadia thread ${args.threadId}. Speak with the user as the orchestrator — clear, calm, and oriented to the live team.`,
    progress: [
      working > 0 ? `${working} specialist${working === 1 ? "" : "s"} working.` : "Team idle.",
      "Current roster:",
      roster,
    ].join("\n"),
    voice:
      ARCADIA_ROLE_VOICE_PRESETS.orchestrator ??
      ARCADIA_ROLE_VOICE_PRESETS.coordinator ??
      DEFAULT_SPEAK_REALTIME_VOICE,
  };
}
