import { expect, test } from "bun:test";

// Unit files share one process, and their order differs between machines. The delegation test once
// called the real fetch module because an earlier file had already loaded it. Reproducing that
// takes two test files in one process, so this runs the pair, in that order, on its own.
test("the delegation test keeps its mock when an earlier file loaded the real fetch module", () => {
  const result = Bun.spawnSync(
    [
      process.execPath,
      "test",
      "--preload",
      "./tests/preload.ts",
      "./tests/fixtures/load-real-fetch-module.test.ts",
      "./tests/unit/external-content-sources.test.ts",
    ],
    { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" }
  );
  const output = result.stdout.toString() + result.stderr.toString();

  expect(result.exitCode, output).toBe(0);
  expect(output).toContain("2 pass");
}, 30_000);
