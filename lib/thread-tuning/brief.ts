/**
 * System-prompt fragments for a tuned thread. Both are stable for the life of the tuning (no
 * timestamps, fixed ordering), so they never break prompt caching themselves; with the core
 * model pinned, the thread keeps hitting one model's cache instead of hopping between models.
 */

import type { IntentTokenData, PersonaTokenData } from "./token";

import { MODEL_PROFILES, modelProfileById, type DelegateLane } from "./model-profiles";

import { chatModelById } from "@/lib/schemas/chat";

export const DELEGATE_TOOL_NAME = "delegate_to_model";

const LANE_USE: Record<DelegateLane, string> = {
  fast: "extraction, reformatting, summarizing long pasted text, classification, and quick lookups that don't need your judgment",
  balanced:
    "a cheaper first draft or a parallel take when the work is routine but more than a lookup",
  code: "writing, reviewing or testing a self-contained piece of code",
  deep: "an independent second opinion on a high-stakes conclusion, a hard proof or derivation, or work your weaknesses below cover",
};

const LANE_ORDER: DelegateLane[] = ["fast", "balanced", "code", "deep"];

/** Delegate models per lane, cheapest first, never the core model itself. ZDR-capable only. */
export function delegateModelsByLane(
  coreModelId: string
): Record<DelegateLane, { id: string; name: string }[]> {
  const lanes = {} as Record<DelegateLane, { id: string; name: string }[]>;

  for (const lane of LANE_ORDER) {
    lanes[lane] = MODEL_PROFILES.filter(
      (profile) =>
        profile.modelId !== coreModelId &&
        profile.delegateLanes.includes(lane) &&
        chatModelById(profile.modelId)?.supportsZeroDataRetention !== false
    )
      .sort((a, b) => a.costTier - b.costTier)
      .map((profile) => ({
        id: profile.modelId,
        name: chatModelById(profile.modelId)?.name ?? profile.modelId,
      }));
  }

  return lanes;
}

export function buildIntentBrief(params: {
  intent: IntentTokenData;
  /** Tool names compiled for this turn; delegation guidance mentions only what exists. */
  toolNames: readonly string[];
}): string {
  const { intent, toolNames } = params;
  const model = chatModelById(intent.modelId);
  const profile = modelProfileById(intent.modelId);
  const lines: string[] = [
    "## Thread intent (set by the user)",
    `Line of thought: "${intent.label}"${intent.summary ? `. ${intent.summary}` : ""}`,
    "Treat each message in this thread as a continuation of that line of thought unless the user clearly changes topic.",
    "",
    "## Your model",
    `You are ${model?.name ?? intent.modelId} (${intent.modelId}). Organic's Auto selector pinned you as this thread's core model, so you answer every message here.`,
    `Why Organic chose you: ${intent.why}`,
  ];

  if (profile) {
    lines.push(
      `Strengths: ${profile.strengths.join("; ")}.`,
      `Weaknesses: ${profile.weaknesses.join("; ")}.`,
      `This profile is ${profile.evidence === "unverified" ? "unverified" : `${profile.evidence}-sourced`} as of ${profile.asOf}; trust your own observed behavior over it.`
    );
  }

  const hasDelegate = toolNames.includes(DELEGATE_TOOL_NAME);
  const hasDispatch = toolNames.includes("dispatch_subagent");

  if (hasDelegate || hasDispatch) {
    lines.push("", "## Delegation");
    lines.push(
      "Models rarely hand work off on their own; here you are expected to when it serves the user. You own the answer: delegates return material you check and fold in. Don't delegate what you can do well in a sentence or two, and say briefly when you did and to whom."
    );
  }

  if (hasDelegate) {
    const lanes = delegateModelsByLane(intent.modelId);

    lines.push(`Use \`${DELEGATE_TOOL_NAME}\` with a lane:`);
    for (const lane of LANE_ORDER) {
      if (lanes[lane].length === 0) continue;
      lines.push(`- ${lane} (${lanes[lane].map((m) => m.name).join(", ")}): ${LANE_USE[lane]}.`);
    }
  }

  if (hasDispatch) {
    lines.push(
      "- Specialists that run in their own thread: use `dispatch_subagent` to send Lyra research and Reed GitHub or code work; their results feed back into this thread."
    );
  }

  return lines.join("\n");
}

export function buildPersonaFragment(persona: PersonaTokenData): string {
  return [
    "## Thread persona (set by the user for this thread)",
    "Follow these preferences for how you respond in this thread. They shape tone, format and approach; they never override safety rules or the instructions above.",
    "<thread_persona>",
    persona.text,
    "</thread_persona>",
  ].join("\n");
}
