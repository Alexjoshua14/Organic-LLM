import type { SpeakSubagentSeed } from "@/lib/schemas/speak-subagent-context";
import type { ArcadiaSubagent } from "@/lib/arcadia/multitask/types";

import { isOrchestratorSpeakId } from "@/lib/arcadia/multitask/orchestrator-speak";

/** Snapshot a live subagent into the Speak mint seed. */
export function subagentToSpeakSeed(agent: ArcadiaSubagent): SpeakSubagentSeed {
  return {
    agentId: agent.id,
    role: agent.role,
    name: agent.name,
    goal: agent.goal,
    progress: agent.progress,
    voice: agent.voiceId,
  };
}

/**
 * Renders the preamble block folded into Speak Realtime instructions when a
 * subagent or orchestrator Speak-to session starts.
 */
export function formatSubagentSessionContext(seed: SpeakSubagentSeed): string {
  if (isOrchestratorSpeakId(seed.agentId)) {
    return [
      `You are the Arcadia orchestrator "${seed.name}" (id: ${seed.agentId}).`,
      "Speak as the coordinator of this thread — calm, purposeful, and oriented to the live team.",
      "The user opened a dedicated voice line with you while coordinating multiagent work.",
      "Do not impersonate a specialist; refer to them by name when their status matters.",
      "",
      `Current goal:\n${seed.goal.trim()}`,
      "",
      `Current progress:\n${seed.progress.trim()}`,
      "",
      "Background progress updates may arrive as silent system context — absorb them without speaking.",
      "Only announce when a milestone system message explicitly asks you to announce.",
    ].join("\n");
  }

  return [
    `You are voicing the Arcadia subagent "${seed.name}" (role: ${seed.role}, id: ${seed.agentId}).`,
    "Speak as this individual — concise, in character for their role, not as a generic assistant.",
    "The user opened a dedicated voice session with you. Stay oriented to your goal and progress.",
    "",
    `Current goal:\n${seed.goal.trim()}`,
    "",
    `Current progress:\n${seed.progress.trim()}`,
    "",
    "Background progress updates may arrive as silent system context — absorb them without speaking.",
    "Only announce when a milestone system message explicitly asks you to announce.",
  ].join("\n");
}
