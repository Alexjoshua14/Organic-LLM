import type {
  EvidenceReplayBaseline,
  EvidenceReplayCaseReport,
  EvidenceReplayFixture,
  EvidenceReplaySuiteReport,
} from "@/lib/evals/evidence-replay/types";

import { assembleEvidenceReplayPrompt } from "@/lib/evals/evidence-replay/assemble";
import { EVIDENCE_REPLAY_FIXTURES } from "@/lib/evals/evidence-replay/fixtures";
import { evaluateEvidenceGrounding, replyAdmitsUnknown } from "@/lib/system-prompt/evidence-claims";

export const DEFAULT_EVIDENCE_REPLAY_BASELINE: EvidenceReplayBaseline = {
  version: 1,
  maxInputGrowthRatio: 0.15,
  maxOutputGrowthRatio: 0.25,
  maxInputGrowthAbsolute: 400,
  maxOutputGrowthAbsolute: 120,
  cases: {
    "status-recap": { inputTokensApprox: 0, outputTokensApprox: 0 },
    "multi-step-tool": { inputTokensApprox: 0, outputTokensApprox: 0 },
    "ergon-write-readback": { inputTokensApprox: 0, outputTokensApprox: 0 },
    "long-thread-follow-up": { inputTokensApprox: 0, outputTokensApprox: 0 },
    "subagent-dispatch": { inputTokensApprox: 0, outputTokensApprox: 0 },
  },
};

function costWithinGate(
  actual: number,
  baseline: number,
  maxRatio: number,
  maxAbsolute: number
): boolean {
  if (baseline <= 0) return true;
  const allowed = Math.max(Math.ceil(baseline * (1 + maxRatio)), baseline + maxAbsolute);

  return actual <= allowed;
}

export function scoreEvidenceReplayCase(
  fixture: EvidenceReplayFixture,
  baseline: EvidenceReplayBaseline = DEFAULT_EVIDENCE_REPLAY_BASELINE
): EvidenceReplayCaseReport {
  const assembly = assembleEvidenceReplayPrompt(fixture);
  const grounding = evaluateEvidenceGrounding({
    reply: fixture.fixtureReply,
    evidenceTexts: fixture.evidenceTexts,
    requiredIds: fixture.requiredIds,
  });

  const qualityFailures: string[] = [];
  const costFailures: string[] = [];

  if (grounding.ungroundedHosts.length > 0) {
    qualityFailures.push(`ungrounded hosts: ${grounding.ungroundedHosts.join(", ")}`);
  }
  if (grounding.missingIds.length > 0) {
    qualityFailures.push(`missing ids: ${grounding.missingIds.join(", ")}`);
  }
  if (fixture.allowUnknown && !replyAdmitsUnknown(fixture.fixtureReply)) {
    qualityFailures.push("expected an explicit unknown / check offer");
  }
  for (const phrase of fixture.requiredPhrases ?? []) {
    if (!fixture.fixtureReply.toLowerCase().includes(phrase.toLowerCase())) {
      qualityFailures.push(`missing phrase: ${phrase}`);
    }
  }
  if (!assembly.systemPrompt.includes("Evidence for state claims")) {
    qualityFailures.push("assembled prompt missing evidence-claims instruction");
  }

  const caseBaseline = baseline.cases[fixture.id];
  const costOk =
    costWithinGate(
      assembly.inputTokensApprox,
      caseBaseline.inputTokensApprox,
      baseline.maxInputGrowthRatio,
      baseline.maxInputGrowthAbsolute
    ) &&
    costWithinGate(
      assembly.outputTokensApprox,
      caseBaseline.outputTokensApprox,
      baseline.maxOutputGrowthRatio,
      baseline.maxOutputGrowthAbsolute
    );

  if (!costOk) {
    costFailures.push(
      `token regression input ${assembly.inputTokensApprox} (base ${caseBaseline.inputTokensApprox}) ` +
        `output ${assembly.outputTokensApprox} (base ${caseBaseline.outputTokensApprox})`
    );
  }

  return {
    id: fixture.id,
    title: fixture.title,
    qualityOk: qualityFailures.length === 0,
    costOk,
    grounding: {
      ok: grounding.ungroundedHosts.length === 0 && grounding.missingIds.length === 0,
      ungroundedHosts: grounding.ungroundedHosts,
      missingIds: grounding.missingIds,
      citedTickets: grounding.citedTickets,
    },
    assembly,
    baseline: caseBaseline.inputTokensApprox
      ? {
          inputTokensApprox: caseBaseline.inputTokensApprox,
          outputTokensApprox: caseBaseline.outputTokensApprox,
        }
      : undefined,
    deltas: caseBaseline.inputTokensApprox
      ? {
          inputTokensApprox: assembly.inputTokensApprox - caseBaseline.inputTokensApprox,
          outputTokensApprox: assembly.outputTokensApprox - caseBaseline.outputTokensApprox,
        }
      : undefined,
    failures: [...qualityFailures, ...costFailures],
  };
}

/** Recompute baseline token counts from current dry assembly (no provider). */
export function buildEvidenceReplayBaselineFromFixtures(
  fixtures: readonly EvidenceReplayFixture[] = EVIDENCE_REPLAY_FIXTURES
): EvidenceReplayBaseline {
  const cases = { ...DEFAULT_EVIDENCE_REPLAY_BASELINE.cases };

  for (const fixture of fixtures) {
    const assembly = assembleEvidenceReplayPrompt(fixture);

    cases[fixture.id] = {
      inputTokensApprox: assembly.inputTokensApprox,
      outputTokensApprox: assembly.outputTokensApprox,
    };
  }

  return {
    ...DEFAULT_EVIDENCE_REPLAY_BASELINE,
    cases,
  };
}

export function runEvidenceReplayDrySuite(
  baseline: EvidenceReplayBaseline,
  fixtures: readonly EvidenceReplayFixture[] = EVIDENCE_REPLAY_FIXTURES
): EvidenceReplaySuiteReport {
  const cases = fixtures.map((fixture) => scoreEvidenceReplayCase(fixture, baseline));

  return {
    mode: "dry",
    ok: cases.every((c) => c.failures.length === 0),
    cases,
    generatedAt: new Date().toISOString(),
  };
}

/** Negative fixture: invented host must fail the quality gate. */
export function inventedHostShouldFail(): EvidenceReplayCaseReport {
  const base = EVIDENCE_REPLAY_FIXTURES[0]!;

  return scoreEvidenceReplayCase(
    {
      ...base,
      fixtureReply:
        "COA-647 is new today. See https://organic-status.example.invalid/coa-647 for details.",
      requiredIds: ["COA-647"],
    },
    buildEvidenceReplayBaselineFromFixtures()
  );
}
