import type { GitCommitEntry } from "./git-log";
import type { ReleaseFragment } from "./fragment";

/** First-parent order, newest first. Each SHA ends its version, including post-bump work. */
export type VersionStep = {
  version: string;
  sha: string;
  commits: GitCommitEntry[];
  fragments: ReleaseFragment[];
  incomplete: boolean;
};

export type ReleaseSnapshot = {
  id: string;
  version: string;
  source: "git" | "archive" | "unavailable";
  steps: VersionStep[];
};

export function selectRange(steps: VersionStep[], to: string, from?: string) {
  const target = steps.findIndex((step) => step.version === to);
  const base = from === undefined ? target + 1 : steps.findIndex((step) => step.version === from);

  if (target < 0 || base < 0 || !steps[base]) return null;

  // The compare UI accepts either order. Semver order need not match ancestry.
  const start = Math.min(target, base);
  const end = Math.max(target, base);
  const range = steps.slice(start, end);

  return {
    fromSha: steps[end].sha,
    toSha: steps[start].sha,
    fromVersion: steps[end].version,
    toVersion: steps[start].version,
    commits: range.flatMap((step) => step.commits),
    fragments: range.flatMap((step) => step.fragments),
    incomplete: range.some((step) => step.incomplete),
  };
}
