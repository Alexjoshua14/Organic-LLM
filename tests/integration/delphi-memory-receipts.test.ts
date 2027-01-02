import { expect, test } from "bun:test";

test("Delphi uses owner-scoped, verified receipts through encrypted memory storage", () => {
  // These doubles stand in for production drivers and must not escape into other integration tests.
  const child = Bun.spawnSync(
    [process.execPath, "run", "test:unit", "tests/fixtures/memory-storage.test.ts"],
    { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" }
  );
  expect(child.exitCode, child.stdout.toString() + child.stderr.toString()).toBe(0);
}, 45000);
