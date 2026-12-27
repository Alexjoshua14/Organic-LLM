import { expect, test } from "bun:test";
import { realpathSync } from "node:fs";

import { isShipped } from "@/lib/release-notes/fragment";

const read = (path: string) => Bun.file(path).text();

test("every tool reaches the one shared release note rule", async () => {
  expect(realpathSync(".claude/rules/release-notes.md")).toBe(
    realpathSync(".agents/rules/release-notes.md")
  );
  for (const tool of [".claude", ".cursor", ".agent"]) {
    expect(realpathSync(`${tool}/skills/release-notes/SKILL.md`)).toBe(
      realpathSync(".agents/skills/release-notes/SKILL.md")
    );
  }
  expect(await read(".cursor/rules/release-notes.mdc")).toContain(".agents/rules/release-notes.md");
  expect(await read("AGENTS.md")).toContain(".agents/skills/release-notes/SKILL.md");
  expect(await read("AGENTS.md")).toContain(".agents/rules/release-notes.md");
});

test("the rule loads for exactly the files the check calls shipped", async () => {
  const rule = await read(".agents/rules/release-notes.md");
  const paths = [...rule.matchAll(/^ {2}- "(.+)"$/gm)].map((match) => match[1]);
  const globs = (await read(".cursor/rules/release-notes.mdc")).match(/^globs: (.+)$/m)![1];

  expect(globs.split(",")).toEqual(paths);
  for (const path of paths) expect(isShipped(path.replace("**", "file.ts"))).toBe(true);

  // Read the folder list out of the check itself, so adding one there without the rule fails.
  const check = await read("lib/release-notes/fragment.ts");
  const folders = check.match(/\^\(([a-z|]+)\)\\\//)![1].split("|");

  expect(folders.map((folder) => `${folder}/**`)).toEqual(paths.filter((p) => p.endsWith("/**")));
});
