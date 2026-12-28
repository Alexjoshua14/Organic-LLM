import "server-only";

import {
  getCachedReleaseNotes,
  upsertCachedReleaseNotes,
} from "@/data/supabase/release-notes-cache";
import { releaseNotesCacheKey } from "@/lib/release-notes/cache-key";
import {
  generateReleaseNotesWithLlm,
  type ReleaseNotesGenerator,
} from "@/lib/release-notes/generate";
import { formatCommitLogForPrompt, type GitCommitEntry } from "@/lib/release-notes/git-log";
import { createSingleFlight } from "@/lib/release-notes/single-flight";
import type { selectRange } from "@/lib/release-notes/versions";
import { ReleaseNotesSchema, type ReleaseNotesCachePayload } from "@/lib/schemas/release-notes";

type Range = NonNullable<ReturnType<typeof selectRange>>;
const flight = createSingleFlight<ReleaseNotesServiceResult>();

type ReleaseNotesServiceResult =
  | { status: "ok"; cached: boolean; payload: ReleaseNotesCachePayload }
  | { status: "empty"; reason: string; message: string };

type ReleaseNotesServiceDeps = {
  getCached?: typeof getCachedReleaseNotes;
  upsertCached?: typeof upsertCachedReleaseNotes;
  generate?: ReleaseNotesGenerator;
  singleFlight?: typeof flight;
};

function supported(notes: unknown, commits: GitCommitEntry[]) {
  const parsed = ReleaseNotesSchema.safeParse(notes);

  if (!parsed.success) return false;

  const sources = new Map(commits.map((commit) => [commit.sha, commit]));
  const citations = [...parsed.data.evidence, ...parsed.data.highlights.map((h) => h.evidence)];

  return citations.every(({ sha, quote }) => {
    const commit = sources.get(sha);

    return commit && (commit.subject.includes(quote) || commit.body.includes(quote));
  });
}

/** Historical comparisons without authored notes retain lazy, SHA-pair generation. */
export async function getOrGenerateReleaseNotes(
  range: Range,
  deps: ReleaseNotesServiceDeps = {}
): Promise<ReleaseNotesServiceResult> {
  const getCached = deps.getCached ?? getCachedReleaseNotes;
  const upsertCached = deps.upsertCached ?? upsertCachedReleaseNotes;
  const generate = deps.generate ?? generateReleaseNotesWithLlm;
  const singleFlight = deps.singleFlight ?? flight;
  const { fromSha, toSha, fromVersion, toVersion, commits } = range;
  const labels = { fromSha, toSha, fromVersion, toVersion };
  const commitCount = commits.length;
  const unavailable = {
    status: "empty" as const,
    reason: "unverified",
    message:
      "Release notes are unavailable for this comparison. The summary could not be verified.",
  };

  if (
    fromSha === toSha ||
    !commitCount ||
    commitCount > 200 ||
    commits[0].sha !== toSha ||
    commits.some((c) => c.sha === fromSha)
  )
    return unavailable;

  return singleFlight.run(releaseNotesCacheKey(labels), async () => {
    try {
      const cached = await getCached({ fromSha, toSha });

      if (
        cached &&
        cached.fromSha === fromSha &&
        cached.toSha === toSha &&
        cached.fromVersion === fromVersion &&
        cached.toVersion === toVersion &&
        cached.commitCount === commitCount &&
        supported(cached.notes, commits)
      ) {
        return { status: "ok", cached: true, payload: cached };
      }

      const { notes, model } = await generate({
        ...labels,
        commitLog: formatCommitLogForPrompt(commits),
      });

      if (!supported(notes, commits)) return unavailable;

      const payload = {
        ...labels,
        commitCount,
        notes,
        model,
        generatedAt: new Date().toISOString(),
      };

      await upsertCached(payload);

      return { status: "ok", cached: false, payload };
    } catch {
      return unavailable;
    }
  });
}

/** Authored public copy takes precedence. Never send preview inventory to the model. */
export async function notesForRange(range: Range) {
  const { fromSha, toSha, fromVersion, toVersion, fragments, commits } = range;

  if (fromSha === toSha) {
    return {
      status: "empty",
      reason: "same_sha",
      message: "Choose two different versions to compare.",
    };
  }
  if (!fragments.length) return getOrGenerateReleaseNotes(range);

  return {
    status: "ok",
    cached: false,
    incomplete: range.incomplete,
    payload: {
      fromSha,
      toSha,
      fromVersion,
      toVersion,
      commitCount: commits.length,
      notes: {
        headline: `Changes in v${toVersion}`,
        summary: range.incomplete
          ? "These notes cover only part of the selected range."
          : `What's changed since v${fromVersion}.`,
        highlights: fragments.map(({ title, detail }) => ({ title, detail })),
      },
    },
  };
}
