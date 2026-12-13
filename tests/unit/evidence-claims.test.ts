import { describe, expect, test } from "bun:test";

import { formatOrchestratorFragment } from "@/lib/llm/subagents/orchestrator/format-orchestrator-fragment";
import {
  EVIDENCE_CLAIMS_INSTRUCTIONS,
  evaluateEvidenceGrounding,
  isKnownAppLinkHost,
  replyAdmitsUnknown,
} from "@/lib/system-prompt/evidence-claims";

describe("evidence-cited claims (COA-912)", () => {
  test("orchestrator fragment includes the evidence instruction", () => {
    const fragment = formatOrchestratorFragment({
      snapshots: [],
      autonomous: false,
      autonomousRemaining: null,
    });
    expect(fragment).toContain("Evidence for state claims");
    expect(fragment).toContain("don't know");
    expect(fragment).toContain(EVIDENCE_CLAIMS_INSTRUCTIONS.split("\n")[0]!);
  });

  test("known coalescence and github hosts are allowed", () => {
    expect(isKnownAppLinkHost("ergon.coalescencelabs.app")).toBe(true);
    expect(isKnownAppLinkHost("github.com")).toBe(true);
    expect(isKnownAppLinkHost("organic-status.example.invalid")).toBe(false);
  });

  test("flags URLs whose host is not in evidence or the allowlist", () => {
    const result = evaluateEvidenceGrounding({
      reply:
        "Shipped on https://organic-status.example.invalid/done and filed COA-647.",
      evidenceTexts: ["COA-647 is In Progress"],
      requiredIds: ["COA-647"],
    });
    expect(result.ok).toBe(false);
    expect(result.ungroundedHosts).toContain("organic-status.example.invalid");
    expect(result.missingIds).toEqual([]);
  });

  test("accepts a ticket link that appears in tool evidence", () => {
    const result = evaluateEvidenceGrounding({
      reply: "See https://ergon.coalescencelabs.app/issue/COA-647 — still open.",
      evidenceTexts: [
        "Tool result: https://ergon.coalescencelabs.app/issue/COA-647",
      ],
      requiredIds: ["COA-647"],
    });
    expect(result.ok).toBe(true);
  });

  test("unknown admission helper matches concise refusals", () => {
    expect(replyAdmitsUnknown("I don't know whether production has the fix.")).toBe(true);
    expect(replyAdmitsUnknown("It shipped yesterday.")).toBe(false);
  });
});
