import { expect, mock, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createReleaseNotesHandler } from "@/lib/api/release-notes-handler";
import { selectRange } from "@/lib/release-notes/versions";
import { checkNotes, snapshot } from "@/scripts/release-notes";

function fixture() {
  const cwd = mkdtempSync(join(tmpdir(), "organic-release-test-"));
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=Fixture",
        "-c",
        "user.email=test@example.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { cwd, encoding: "utf8" }
    ).trim();
  const write = (path: string, value: unknown) =>
    writeFileSync(join(cwd, path), JSON.stringify(value));
  const commit = (title: string) => {
    git("add", "app", "package.json", "release-notes");
    git("commit", "-qm", title);

    return git("rev-parse", "HEAD");
  };
  const change = (title: string) => {
    const path = "app/" + title + ".ts";

    write(path, title);
    write("release-notes/" + title + "-1234abcd.json", {
      title,
      detail: "Details for " + title,
      path,
    });
  };

  git("init", "-q", "-b", "base");
  mkdirSync(join(cwd, "app"));
  mkdirSync(join(cwd, "release-notes"));
  write("package.json", { version: "2.0.0" });
  change("original");
  const base = commit("Initial version");

  return {
    cwd,
    git,
    write,
    commit,
    change,
    base,
    clean: () => rmSync(cwd, { recursive: true, force: true }),
  };
}

test("parallel notes merge cleanly, use the exact end of each version, and roll back without live Git", async () => {
  const { cwd, git, write, commit, change, base, clean } = fixture();

  try {
    git("switch", "-qc", "one");
    write("package.json", { version: "1.0.0" });
    change("first");
    const one = commit("First change");

    git("switch", "-qc", "two", base);
    change("second");
    const two = commit("Second change");

    checkNotes(cwd, base, one);
    checkNotes(cwd, base, two);
    git("switch", "-q", "one");
    git("merge", "-q", "--no-edit", two);
    const merge = git("rev-parse", "HEAD");
    const old = await snapshot(cwd, "1.0.0");

    write("package.json", { version: "1.1.0" });
    change("third");
    commit("Bump version");
    change("late");
    const tip = commit("Same version, later fix");
    const build = await snapshot(cwd, "1.1.0");

    expect(build.steps.map((step) => step.sha)).toEqual([tip, merge, base]);
    expect(selectRange(build.steps, "1.0.0")?.fragments.map((n) => n.title)).toEqual([
      "first",
      "second",
    ]);
    expect(selectRange(build.steps, "1.1.0")?.fragments.map((n) => n.title)).toEqual([
      "late",
      "third",
    ]);
    expect(selectRange(build.steps, "2.0.0", "1.1.0")).toMatchObject({ fromSha: base, toSha: tip });
    expect(selectRange(old.steps, "1.1.0")).toBeNull();

    const handler = createReleaseNotesHandler({
      auth: async () => ({ userId: "signed-in" }),
      snapshot: () => old,
      version: "1.0.0",
      env: { VERCEL_ENV: "production", VERCEL_GIT_COMMIT_SHA: merge },
    });
    const response = await handler(new Request("https://example.invalid/?version=1.0.0"));

    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const body = await response.json();

    expect(body.currentSha).toBe(merge);
    expect(body.result.payload.notes.highlights).toHaveLength(2);
    expect(JSON.stringify(body)).not.toMatch(/original|third|late|app\/|manifest|prs|subject/);
    expect((await handler(new Request("https://example.invalid/?version=1.1.0"))).status).toBe(404);
  } finally {
    clean();
  }
});

test("a bad historical note cannot suppress newer verified ranges or enter their summaries", async () => {
  const { cwd, write, commit, change, clean } = fixture();

  try {
    write("package.json", { version: "2.1.0" });
    write("release-notes/stale-1234abcd.json", {
      path: "app/original.ts",
      title: "Stale",
      detail: "This file changed in an earlier release.",
    });
    const previous = commit("Unrelated note");

    write("package.json", { version: "2.2.0" });
    change("fresh");
    const current = commit("Fresh changes");
    const { steps } = await snapshot(cwd, "2.2.0");

    expect(selectRange(steps, "2.2.0")).toMatchObject({
      fromSha: previous,
      toSha: current,
      fragments: [{ title: "fresh", detail: "Details for fresh", path: "app/fresh.ts" }],
    });
    expect(selectRange(steps, "2.1.0")).toBeNull();
    expect(selectRange(steps, "2.2.0", "2.0.0")).toBeNull();
  } finally {
    clean();
  }
});

test("a shallow merge cannot present a partial side branch as complete history", async () => {
  const { cwd, git, write, commit, change, clean } = fixture();

  try {
    git("switch", "-qc", "side");
    change("earlier");
    commit("Earlier work");
    change("later");
    const side = commit("Later work");

    git("switch", "-q", "base");
    write("package.json", { version: "2.1.0" });
    change("mainline");
    commit("Current version");
    git("merge", "-q", "--no-edit", side);
    writeFileSync(join(cwd, ".git/shallow"), side + "\n");

    const { steps } = await snapshot(cwd, "2.1.0");

    expect(selectRange(steps, "2.1.0")).toBeNull();
  } finally {
    clean();
  }
});

test("CI rejects missing, reused or unrelated notes and a dirty tree cannot supply a release", async () => {
  const { cwd, write, commit, base, clean } = fixture();

  try {
    write("app/changed.ts", "change");
    await expect(snapshot(cwd, "2.0.0")).rejects.toThrow();
    commit("No fragment");
    expect(() => checkNotes(cwd, base, "HEAD")).toThrow("Missing release note");
    write("release-notes/wrong-deadbeef.json", {
      path: "app/other.ts",
      title: "Wrong",
      detail: "No such change",
    });
    commit("Wrong reference");
    expect(() => checkNotes(cwd, base, "HEAD")).toThrow("must reference");
    write("release-notes/original-1234abcd.json", {});
    commit("Edited old note");
    expect(() => checkNotes(cwd, base, "HEAD")).toThrow("new regular files");
  } finally {
    clean();
  }
});

test("signed out requests cannot read the build, and an archive never exposes its admin inventory", async () => {
  const read = mock(() => ({
    id: "archive",
    source: "archive" as const,
    version: "1.0.0",
    steps: [],
  }));
  const sha = "1".repeat(40);
  const request = new Request("https://example.invalid/");
  const get = (userId: string | null) =>
    createReleaseNotesHandler({
      auth: async () => ({ userId }),
      snapshot: read,
      version: "1.0.0",
      env: {
        ORGANIC_DEPLOYMENT: "aetherion",
        ORGANIC_RELEASE_SHA: sha,
        ORGANIC_PREVIEW_MANIFEST: JSON.stringify({
          sha,
          deployedAt: "2026-12-13T08:00:00Z",
          prs: [{ number: 1, sha, title: "Private inventory" }],
        }),
      },
    })(request);

  expect((await get(null)).status).toBe(401);
  expect(read).not.toHaveBeenCalled();
  const response = await get("signed-in");

  expect(response.status).toBe(503);
  expect(await response.text()).not.toMatch(/Private inventory|prs|manifest|sha/);
});
