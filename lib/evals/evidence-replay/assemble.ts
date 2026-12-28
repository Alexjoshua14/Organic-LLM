import type {
  EvidenceReplayAssembly,
  EvidenceReplayCaseId,
  EvidenceReplayFixture,
} from "@/lib/evals/evidence-replay/types";

import { approximateTokenCount } from "@/lib/chat/approximate-token-count";
import { formatOrchestratorFragment } from "@/lib/llm/subagents/orchestrator/format-orchestrator-fragment";
import { SYSTEM_PROMPT } from "@/lib/system-prompt/prompt-v0";
import { EVIDENCE_CLAIMS_INSTRUCTIONS } from "@/lib/system-prompt/evidence-claims";
import { GITHUB_TOOL_INSTRUCTIONS } from "@/lib/system-prompt/github";
import { MANAGE_TASKS_TOOL_INSTRUCTIONS } from "@/lib/system-prompt/ergon";

/** Surfaces that exercise the COA-912 instruction in dry mode. */
export function surfaceForCase(caseId: EvidenceReplayCaseId): "orchestrator" | "main-chat" {
  if (caseId === "status-recap" || caseId === "subagent-dispatch") return "orchestrator";

  return "main-chat";
}

function mainChatToolInstructions(): string {
  return [EVIDENCE_CLAIMS_INSTRUCTIONS, MANAGE_TASKS_TOOL_INSTRUCTIONS, GITHUB_TOOL_INSTRUCTIONS]
    .join("\n")
    .trim();
}

/**
 * Assembles the stable prompt pieces a dry replay would send — no providers, no network.
 */
export function assembleEvidenceReplayPrompt(
  fixture: EvidenceReplayFixture
): EvidenceReplayAssembly {
  const surface = surfaceForCase(fixture.id);
  const toolInstructions = mainChatToolInstructions();
  const orchestrator = formatOrchestratorFragment({
    snapshots: [],
    autonomous: false,
    autonomousRemaining: null,
  });

  const systemPrompt =
    surface === "orchestrator"
      ? `${SYSTEM_PROMPT}\n\n${orchestrator}`
      : `${SYSTEM_PROMPT}\n\nTool Instructions:\n${toolInstructions}`;

  const inputBlob = [systemPrompt, fixture.userMessage, ...fixture.evidenceTexts].join("\n");

  return {
    caseId: fixture.id,
    surface,
    systemPrompt,
    toolInstructions,
    inputTokensApprox: approximateTokenCount(inputBlob),
    outputTokensApprox: approximateTokenCount(fixture.fixtureReply),
  };
}
