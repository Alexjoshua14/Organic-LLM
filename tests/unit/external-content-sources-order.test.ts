import { expect, test } from "bun:test";
import { resolve } from "node:path";

// Unit files share one process, and their order differs between machines. The delegation test once
// called the real fetch module because an earlier file had already loaded it. Reproducing that
// takes two test files in one process, so this runs the pair, in that order, on its own.
test("the delegation test keeps its mock when an earlier file loaded the real fetch module", () => {
  // The order check below reads Bun's "(pass)" lines. Bun hides them when it detects a coding agent
  // and prints a tick instead when color is forced.
  const { CLAUDECODE: _c, AGENT: _a, REPL_ID: _r, ...env } = process.env;
  const result = Bun.spawnSync(
    [
      process.execPath,
      "test",
      "--preload",
      "./tests/preload.ts",
      "--preload",
      "./tests/fixtures/offline-preload.ts",
      "./tests/fixtures/load-real-fetch-module.ts",
      "./tests/unit/external-content-sources.test.ts",
    ],
    {
      cwd: resolve(import.meta.dir, "../.."),
      env: { ...env, FORCE_COLOR: "0", NO_COLOR: "1" },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 20_000,
    }
  );
  const output = result.stdout.toString() + result.stderr.toString();
  const loaded = output.indexOf("(pass) the real fetch module is loaded and offline");
  const delegated = output.indexOf("(pass) getWebpageContent DMZ delegation");

  expect(result.exitCode, output).toBe(0);
  expect(loaded, output).toBeGreaterThan(-1);
  expect(delegated, output).toBeGreaterThan(loaded);
}, 30_000);
