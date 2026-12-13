import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  buildEvidenceReplayBaselineFromFixtures,
  EVIDENCE_REPLAY_FIXTURES,
  inventedHostShouldFail,
  runEvidenceReplayDrySuite,
  type EvidenceReplayBaseline,
} from "@/lib/evals/evidence-replay";

const BASELINE_PATH = join(
  import.meta.dir,
  "../evals/evidence-replay/baseline.json"
);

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

  test("committed baseline matches current dry assembly within regenerate tolerance", () => {
    const committed = loadBaseline();
    const fresh = buildEvidenceReplayBaselineFromFixtures();
    for (const fixture of EVIDENCE_REPLAY_FIXTURES) {
      expect(committed.cases[fixture.id].inputTokensApprox).toBe(
        fresh.cases[fixture.id].inputTokensApprox
      );
      expect(committed.cases[fixture.id].outputTokensApprox).toBe(
        fresh.cases[fixture.id].outputTokensApprox
      );
    }
  });
});
