/**
 * Client-safe presentation helpers for the admin preview brief.
 * Curation and title cleanup only — no env access, no HTML.
 */

export type BriefPr = {
  number: number;
  title: string;
  sha: string;
  description: string | null;
  path: string | null;
  prUrl: string;
};

export type CuratedBrief = {
  /** Tryable change preferred; otherwise newest numbered entry. */
  lead: BriefPr | null;
  rest: BriefPr[];
};

const CONVENTIONAL_PREFIX =
  /^(?:feat|fix|chore|docs|refactor|test|style|perf|build|ci)(?:\([^)]*\))?:\s*/i;
const TICKET_PREFIX = /^(?:coa|COA)-\d+\b[:\s-]*/;
const TICKET_INLINE = /\s*\((?:coa|COA)-\d+\)\s*/g;
const AUDIT_NOISE = /\b(?:audit|fix)\s*#\d+\b[:\s-]*/gi;

/** Concise human headline from a manifest title (no invented copy). */
export function humanBriefTitle(raw: string): string {
  let title = raw.trim();

  title = title.replace(CONVENTIONAL_PREFIX, "");
  title = title.replace(TICKET_PREFIX, "");
  title = title.replace(TICKET_INLINE, " ");
  title = title.replace(AUDIT_NOISE, "");
  title = title.replace(/\s+/g, " ").trim();

  if (!title) return raw.trim();

  return title.charAt(0).toUpperCase() + title.slice(1);
}

/** Short path leaf for try CTAs — "rabbitholes", "cards". */
export function briefPathLabel(path: string): string {
  const bare = path.split("?")[0] ?? path;
  const segments = bare.split("/").filter(Boolean);
  const leaf = segments[segments.length - 1] ?? bare;

  return leaf.replace(/[-_]/g, " ");
}

function byNewerFirst(a: BriefPr, b: BriefPr): number {
  return b.number - a.number;
}

/**
 * Prefer tryable (deep-linked) work as the feature lead, then newer PRs.
 * Avoids lowest-number / audit-first walls from raw manifest order.
 */
export function curateBriefPrs(prs: readonly BriefPr[]): CuratedBrief {
  if (prs.length === 0) {
    return { lead: null, rest: [] };
  }

  const tryable = [...prs].filter((pr) => pr.path != null).sort(byNewerFirst);
  const reference = [...prs].filter((pr) => pr.path == null).sort(byNewerFirst);
  const ordered = tryable.length > 0 ? [...tryable, ...reference] : [...prs].sort(byNewerFirst);
  const [lead, ...rest] = ordered;

  return { lead: lead ?? null, rest };
}
