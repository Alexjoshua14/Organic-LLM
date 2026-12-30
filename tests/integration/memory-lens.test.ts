import { expect, test } from "bun:test";

test.each([
  ["search and sorting", "./tests/fixtures/memory-lens.test.tsx", "memory search page"],
  ["archive and voting", "./tests/fixtures/memory-lens.test.tsx", "memory management and voting"],
  ["correction and erase", "./tests/fixtures/memory-lens.test.tsx", "memory history"],
  ["consent and review", "./tests/fixtures/memory-lens.test.tsx", "memory trust"],
  ["Delphi receipt and Undo", "./tests/fixtures/memory-ingest-receipts.test.tsx", ""],
  ["server rate limits and identity", "./tests/fixtures/memory-rate-limits.test.ts", ""],
])(
  "memory lens %s regressions",
  (_name, fixture, group) => {
    // Bun module mocks are process-global. Isolate the real page from other suites' server mocks.
    const result = Bun.spawnSync(
      [
        process.execPath,
        "test",
        "--preload",
        "./tests/jsdom-preload.ts",
        "--preload",
        "./tests/preload.ts",
        fixture!,
        ...(group ? ["-t", group, "--timeout", "15000"] : []),
      ],
      { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" }
    );

    expect(result.exitCode, result.stdout.toString() + result.stderr.toString()).toBe(0);
  },
  30000
);
