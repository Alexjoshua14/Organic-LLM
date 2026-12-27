import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { isNote, isShipped, readFragment } from "../lib/release-notes/fragment";
import { listCommitsBetween } from "../lib/release-notes/git-log";
import type { ReleaseSnapshot, VersionStep } from "../lib/release-notes/versions";

function repository(cwd: string) {
  return (...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }).trimEnd();
}

type Git = ReturnType<typeof repository>;

function changes(git: Git, from: string, to: string) {
  const paths = (filter: string) =>
    git("diff", "--no-renames", "--name-only", "-z", "--diff-filter=" + filter, from, to, "--")
      .split("\0")
      .filter(Boolean);
  const changed = new Set(paths("ACDMRTUXB"));
  const added = new Set(paths("A"));
  const fragments = [];

  for (const path of changed) {
    if (!isNote(path)) continue;
    if (!added.has(path) || !git("ls-tree", to, "--", path).startsWith("100644 blob ")) {
      throw new Error("Release notes must be new regular files. Leave earlier notes intact.");
    }
    fragments.push(readFragment(path, git("show", to + ":" + path), changed));
  }

  return { fragments, shipped: [...changed].some(isShipped) };
}

export function checkNotes(cwd: string, base: string, head: string) {
  const git = repository(cwd);
  const { fragments, shipped } = changes(git, git("merge-base", base, head), head);

  if (shipped && !fragments.length) {
    throw new Error("Missing release note. Follow .agents/skills/release-notes/SKILL.md.");
  }
}

export async function snapshot(cwd: string, version: string): Promise<ReleaseSnapshot> {
  const id = randomUUID();

  // The combined preview is exported without .git. Its worker verifies the Next build
  // before supplying the synthetic commit at startup. Never borrow an ancestor repo.
  if (!existsSync(join(cwd, ".git"))) return { id, version, source: "archive", steps: [] };

  const git = repository(cwd);
  const head = git("rev-parse", "HEAD");
  // Git log and rev-list both silently stop at shallow boundaries, including on
  // merged side branches. A boundary at the excluded base itself is safe.
  const shallowFile = git("rev-parse", "--path-format=absolute", "--git-path", "shallow");
  const boundaries = new Set(
    existsSync(shallowFile) ? readFileSync(shallowFile, "utf8").trim().split("\n") : []
  );
  const packageAt = (sha: string): string => {
    const value = JSON.parse(git("show", sha + ":package.json")).version;

    if (typeof value !== "string" || !/^\d+\.\d+\.\d+$/.test(value)) throw new Error("Bad version");

    return value;
  };

  const dirty = [
    git("diff", "--name-only", "-z", head, "--"),
    git("ls-files", "--others", "--exclude-standard", "-z"),
  ].flatMap((output) => output.split("\0"));

  if (packageAt(head) !== version || dirty.some((path) => isShipped(path) || isNote(path))) {
    throw new Error("Checkout differs from the release commit");
  }

  const steps: VersionStep[] = [];
  function endpoint(sha: string, label: string) {
    steps.push({ sha, version: label, fragments: [], commits: [], incomplete: false });
  }
  endpoint(head, version);
  // The preceding release ends immediately BEFORE a version change. Ignore tags on
  // unrelated branches and never infer a parent beyond a shallow clone boundary.
  const bumps = git(
    "log",
    "--first-parent",
    "--format=%P",
    "-G",
    '"version"\\s*:',
    head,
    "--",
    "package.json"
  );

  for (const parents of bumps.split("\n")) {
    const sha = parents.split(" ")[0];

    if (!sha || !git("ls-tree", sha, "--", "package.json")) break;
    const label = packageAt(sha);

    if (label === steps.at(-1)?.version) continue;
    if (steps.some((step) => step.version === label)) break;
    endpoint(sha, label);
  }

  for (const [index, step] of steps.entries()) {
    const previous = steps[index + 1];

    if (!previous) break;
    const fromSha = previous.sha;
    const toSha = step.sha;
    const result = await listCommitsBetween({ fromSha, toSha }, async (args) => ({
      stdout: git(...args),
      stderr: "",
    }));
    const shas = git("rev-list", fromSha + ".." + toSha).split("\n");

    if (
      !result.ok ||
      shas.some((sha) => boundaries.has(sha)) ||
      result.commits.length !== shas.length ||
      result.commits.some((commit, i) => commit.sha !== shas[i])
    ) {
      // A truncated log is never evidence for a complete summary.
      steps.length = index + 1;
      break;
    }
    let diff;

    try {
      diff = changes(git, fromSha, toSha);
    } catch {
      // Keep the verified newer suffix and its base. Never fill a suspect range
      // with generated copy or discard the entire build for an old invalid note.
      steps.length = index + 1;
      break;
    }
    const { fragments, shipped } = diff;

    step.commits = result.commits;
    step.fragments = fragments;
    const addedNotes = new Set(fragments.map((fragment) => fragment.path));

    step.incomplete =
      shipped &&
      (!fragments.length ||
        step.commits.some(
          ({ paths }) =>
            paths.some(isShipped) && !paths.some((path) => addedNotes.has(path) || isNote(path))
        ));
  }

  return { id, version, source: "git", steps };
}

if (import.meta.main) {
  const [command, base, head = "HEAD"] = process.argv.slice(2);

  if (command === "check" && base) {
    checkNotes(process.cwd(), base, head);
  } else if (command === "snapshot") {
    const { version } = await Bun.file("package.json").json();
    const data = await snapshot(process.cwd(), version).catch(() => {
      console.warn("Release history could not be verified. Notes will be unavailable.");

      return { id: randomUUID(), version, source: "unavailable", steps: [] };
    });

    writeFileSync(".release-notes.json", JSON.stringify(data));
  } else {
    throw new Error("Expected snapshot or check <base> [head]");
  }
}
