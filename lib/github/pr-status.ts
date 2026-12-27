/**
 * Reduces GitHub's check runs, commit statuses and reviews to a verdict that never claims more
 * than was read: an unreadable or truncated source can show a failure, but never a pass.
 */

export type GithubCheckRun = { name: string; status: string; conclusion: string | null };
export type GithubCommitStatus = { context: string; state: string };
export type GithubReview = { author: string; state: string; submittedAt: string | null };

/** One page of a GitHub collection. `truncated` means more exist than were returned. */
export type GithubPage<T> = { items: T[]; truncated: boolean };

export type GithubChecksVerdict = "passing" | "failing" | "pending" | "none" | "unknown";

const NAMED_CHECKS = 10;
const FAILED_CONCLUSIONS = new Set([
  "failure",
  "timed_out",
  "cancelled",
  "action_required",
  "startup_failure",
  "stale",
]);
const PASSED_CONCLUSIONS = new Set(["success", "neutral", "skipped"]);

type Source<T> = GithubPage<T> | { unavailable: string };

export function summarizeChecks(
  checkRuns: Source<GithubCheckRun>,
  statuses: Source<GithubCommitStatus>
) {
  const failed: string[] = [];
  const pending: string[] = [];
  const unread: string[] = [];
  let unrecognized = false;
  let total = 0;

  if ("unavailable" in checkRuns) unread.push(`check runs: ${checkRuns.unavailable}`);
  else {
    if (checkRuns.truncated) unread.push("check runs: more than one page");
    for (const run of checkRuns.items) {
      total++;
      if (run.status !== "completed") pending.push(run.name);
      else if (FAILED_CONCLUSIONS.has(run.conclusion ?? "")) failed.push(run.name);
      else if (!PASSED_CONCLUSIONS.has(run.conclusion ?? "")) unrecognized = true;
    }
  }

  if ("unavailable" in statuses) unread.push(`commit statuses: ${statuses.unavailable}`);
  else {
    if (statuses.truncated) unread.push("commit statuses: more than one page");
    for (const status of statuses.items) {
      total++;
      if (status.state === "failure" || status.state === "error") failed.push(status.context);
      else if (status.state === "pending") pending.push(status.context);
      else if (status.state !== "success") unrecognized = true;
    }
  }

  const verdict: GithubChecksVerdict = failed.length
    ? "failing"
    : pending.length
      ? "pending"
      : unread.length || unrecognized
        ? "unknown"
        : total === 0
          ? "none"
          : "passing";

  return {
    verdict,
    total,
    failed: failed.slice(0, NAMED_CHECKS),
    pending: pending.slice(0, NAMED_CHECKS),
    unread,
  };
}

/** Each reviewer's latest decision. Comments never replace an approval or a change request. */
export function summarizeReviews(reviews: Source<GithubReview>) {
  if ("unavailable" in reviews) {
    return { summary: "unknown" as const, unavailable: reviews.unavailable };
  }

  const latest = new Map<string, string>();

  for (const review of [...reviews.items].sort(
    (a, b) => Date.parse(a.submittedAt ?? "") - Date.parse(b.submittedAt ?? "")
  )) {
    if (["APPROVED", "CHANGES_REQUESTED", "DISMISSED"].includes(review.state)) {
      latest.set(review.author, review.state);
    }
  }

  const by = (state: string) =>
    [...latest].filter(([, value]) => value === state).map(([author]) => author);
  const approvedBy = by("APPROVED");
  const changesRequestedBy = by("CHANGES_REQUESTED");
  const summary = changesRequestedBy.length
    ? ("changes_requested" as const)
    : reviews.truncated
      ? ("unknown" as const)
      : approvedBy.length
        ? ("approved" as const)
        : ("no_decision" as const);

  return { summary, approvedBy, changesRequestedBy };
}
