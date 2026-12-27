import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  buildEvidenceReplayBaselineFromFixtures,
  DEFAULT_EVIDENCE_REPLAY_BASELINE,
  EVIDENCE_REPLAY_FIXTURES,
  inventedHostShouldFail,
  runEvidenceReplayDrySuite,
  type EvidenceReplayBaseline,
} from "@/lib/evals/evidence-replay";

const BASELINE_PATH = join(import.meta.dir, "../evals/evidence-replay/baseline.json");

function loadBaseline(): EvidenceReplayBaseline {
  return JSON.parse(readFileSync(BASELINE_PATH, "utf8")) as EvidenceReplayBaseline;
}

describe("evidence replay dry suite (COA-917)", () => {
  test("covers the five synthetic cases", () => {
    expect(EVIDENCE_REPLAY_FIXTURES.map((f) => f.id)).toEqual([
      "status-recap",
      "multi-step-tool",
      "ergon-write-readback",
      "long-thread-follow-up",
      "subagent-dispatch",
    ]);
  });

  test("dry mode passes quality and cost gates against the committed baseline", () => {
    const report = runEvidenceReplayDrySuite(loadBaseline());
    expect(report.mode).toBe("dry");
    if (!report.ok) {
      const detail = report.cases
        .filter((c) => c.failures.length > 0)
        .map((c) => `${c.id}: ${c.failures.join("; ")}`)
        .join("\n");
      throw new Error(`evidence replay dry suite failed:\n${detail}`);
    }
    expect(report.cases.every((c) => c.qualityOk && c.costOk)).toBe(true);
    expect(
      report.cases.every((c) => c.assembly.systemPrompt.includes("Evidence for state claims"))
    ).toBe(true);
  });

  test("invented hosts fail the quality gate", () => {
    const bad = inventedHostShouldFail();
    expect(bad.qualityOk).toBe(false);
    expect(bad.grounding.ungroundedHosts).toContain("organic-status.example.invalid");
  });

  test("the committed limits apply to current prompts and fixed reference replies", () => {
    const committed = loadBaseline();
    expect(DEFAULT_EVIDENCE_REPLAY_BASELINE).toEqual(committed);
    const fresh = buildEvidenceReplayBaselineFromFixtures();
    for (const { id } of EVIDENCE_REPLAY_FIXTURES) {
      const current = fresh.cases[id];
      const reference = committed.cases[id];
      const delta = current.inputTokensApprox - reference.inputTokensApprox;
      expect(delta).toBeLessThanOrEqual(committed.maxInputGrowthAbsolute);
      expect(delta).toBeLessThanOrEqual(
        reference.inputTokensApprox * committed.maxInputGrowthRatio
      );
      expect(current.outputTokensApprox).toBe(reference.outputTokensApprox);
    }
  });

  test("a prompt at the absolute cap passes, one token more fails even within the ratio", () => {
    const baseline = buildEvidenceReplayBaselineFromFixtures();
    const reference = baseline.cases["status-recap"];
    reference.inputTokensApprox -= baseline.maxInputGrowthAbsolute;
    expect(runEvidenceReplayDrySuite(baseline).ok).toBe(true);
    reference.inputTokensApprox -= 1;
    const [failed] = runEvidenceReplayDrySuite(baseline).cases;
    expect(failed?.costOk).toBe(false);
    expect(failed?.qualityOk).toBe(true);
  });

  test("the percent limit protects small outputs below the absolute cap", () => {
    const baseline = buildEvidenceReplayBaselineFromFixtures();
    const reference = baseline.cases["multi-step-tool"];
    reference.outputTokensApprox = Math.ceil(
      reference.outputTokensApprox / (1 + baseline.maxOutputGrowthRatio)
    );
    expect(runEvidenceReplayDrySuite(baseline).ok).toBe(true);
    reference.outputTokensApprox -= 1;
    expect(runEvidenceReplayDrySuite(baseline).ok).toBe(false);
  });

  test("zero and malformed costs cannot silently disable the gate", () => {
    const baseline = buildEvidenceReplayBaselineFromFixtures();
    for (const n of [0, -1, NaN, Infinity]) {
      baseline.cases["status-recap"].inputTokensApprox = n;
      expect(runEvidenceReplayDrySuite(baseline).ok).toBe(false);
    }
  });
});
