#!/usr/bin/env bun
/**
 * Dry evidence replay (COA-917): prompt assembly + quality/cost gates, no paid providers.
 *
 *   bun scripts/eval-evidence-replay-dry.ts
 *   bun scripts/eval-evidence-replay-dry.ts --write-baseline
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import {
  buildEvidenceReplayBaselineFromFixtures,
  runEvidenceReplayDrySuite,
  type EvidenceReplayBaseline,
} from "@/lib/evals/evidence-replay";

const root = join(import.meta.dir, "..");
const baselinePath = join(root, "tests/evals/evidence-replay/baseline.json");
const writeBaseline = process.argv.includes("--write-baseline");

if (writeBaseline) {
  const baseline = buildEvidenceReplayBaselineFromFixtures();
  mkdirSync(dirname(baselinePath), { recursive: true });
  writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
  console.log(`Wrote ${baselinePath}`);
}

const baseline = writeBaseline
  ? buildEvidenceReplayBaselineFromFixtures()
  : (JSON.parse(readFileSync(baselinePath, "utf8")) as EvidenceReplayBaseline);

const report = runEvidenceReplayDrySuite(baseline);

for (const c of report.cases) {
  const reference = baseline.cases[c.id];
  const inputDelta = c.assembly.inputTokensApprox - reference.inputTokensApprox;
  const outputDelta = c.assembly.outputTokensApprox - reference.outputTokensApprox;
  const mark = c.failures.length === 0 ? "ok" : "FAIL";
  console.log(
    `${mark} ${c.id} quality=${c.qualityOk} cost=${c.costOk} ` +
      `in=${c.assembly.inputTokensApprox} (Δ${inputDelta}) out=${c.assembly.outputTokensApprox} (Δ${outputDelta})` +
      (c.failures.length ? ` :: ${c.failures.join("; ")}` : "")
  );
}

console.log(report.ok ? "evidence replay dry suite passed" : "evidence replay dry suite failed");
process.exit(report.ok ? 0 : 1);
