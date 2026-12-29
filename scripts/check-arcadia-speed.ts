import type { Sample, Scenario } from "../tests/helpers/arcadia-load-budget";

import { spawnSync } from "node:child_process";
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  ARCADIA_BUDGET_MS,
  NETWORK_ROUND_TRIP_MS,
  SAMPLE_COUNT,
  SCENARIOS,
  budgetTarget,
  checkLoads,
} from "../tests/helpers/arcadia-load-budget";

const target = budgetTarget(process.env);
const directory = mkdtempSync(join(tmpdir(), "arcadia-load-"));

function run(title: string, ...args: string[]) {
  process.stdout.write((process.env.GITHUB_ACTIONS ? `::group::${title}` : title) + "\n");
  const child = spawnSync("bun", ["run", ...args], {
    env: { ...process.env, ARCADIA_LOAD_DIR: directory },
    stdio: "inherit",
  });

  if (process.env.GITHUB_ACTIONS) process.stdout.write("::endgroup::\n");
  if (child.error) throw child.error;
  if (child.status !== 0) throw new Error(`${title} did not finish successfully`);
}

try {
  run(
    "Prepare each encrypted thread",
    "test:integration",
    "tests/integration/arcadia-message-page.test.ts",
    "-t",
    "prepare the Arcadia performance fixture"
  );
  run(
    "Measure components, opens, switches and delayed responses",
    "test:e2e",
    "--config",
    "tests/e2e/arcadia-load.playwright.config.ts"
  );

  // Read from a fresh directory. A skipped stage cannot reuse numbers from an earlier run.
  const results: Partial<Record<Scenario, Sample[]>> = {};

  for (const { id: scenario } of SCENARIOS) {
    results[scenario] = JSON.parse(readFileSync(join(directory, `${scenario}.json`), "utf8"));
  }
  const { rows: timings, failed } = checkLoads(results, target);
  const rows = timings.map((row) => ({
    ...row,
    pageBytes:
      row.stage === "data"
        ? statSync(join(directory, `snapshot-${row.thread}.json`)).size
        : undefined,
  }));
  const passed = rows.filter((row) => row.verdict === "pass").length;
  const summary = [
    "### Arcadia load times",
    "",
    `**${passed} of ${rows.length} cases** within ${ARCADIA_BUDGET_MS} ms. Each case uses its own median of ${SAMPLE_COUNT} trials. Overruns ${target === "develop" ? "warn" : "fail this check"}. Each delayed switch includes its own page preparation and two ${NETWORK_ROUND_TRIP_MS} ms round trips.`,
    "",
    "| Scenario | Median (ms) | Range (ms) | Page size or phase medians (ms) | Result |",
    "| --- | ---: | ---: | --- | --- |",
  ];

  for (const {
    name,
    ms,
    min,
    max,
    readyMs,
    pageBytes,
    firstPaintMs,
    responseMs,
    streamMs,
    unlockedMs,
    verdict,
  } of rows) {
    const phases = [];

    if (pageBytes) phases.push(`${pageBytes} bytes`);
    if (firstPaintMs || unlockedMs) phases.push(`UI ${readyMs.toFixed(1)}`);
    if (firstPaintMs) phases.push(`paint ${firstPaintMs.toFixed(1)}`);
    if (responseMs) phases.push(`page ${responseMs.toFixed(1)}`);
    if (streamMs) phases.push(`stream ${streamMs.toFixed(1)}`);
    if (unlockedMs) phases.push(`unlocked ${unlockedMs.toFixed(1)}`);
    summary.push(
      `| ${name} | ${ms.toFixed(2)} | ${min.toFixed(1)}–${max.toFixed(1)} | ${phases.join(" · ") || "—"} | ${verdict} |`
    );
    if (verdict !== "pass") {
      process.stdout.write(
        `::${verdict} title=Arcadia load time::${name} took ${ms.toFixed(2)} ms (budget ${ARCADIA_BUDGET_MS} ms)\n`
      );
    }
  }
  const markdown = summary.join("\n") + "\n";

  process.stdout.write(markdown);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  if (process.env.ARCADIA_LOAD_REPORT) {
    writeFileSync(
      process.env.ARCADIA_LOAD_REPORT,
      JSON.stringify(
        {
          budgetMs: ARCADIA_BUDGET_MS,
          target,
          failed,
          roundTripMs: NETWORK_ROUND_TRIP_MS,
          rows,
        },
        null,
        2
      )
    );
  }
  if (failed) process.exitCode = 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
}
