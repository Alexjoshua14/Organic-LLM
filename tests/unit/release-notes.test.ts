import { describe, expect, mock, test } from "bun:test";

mock.module("server-only", () => ({}));

import {
  normalizeSha,
  parseReleaseNotesCacheKey,
  releaseNotesCacheKey,
} from "@/lib/release-notes/cache-key";
import { assertPromptExcludesUserContent } from "@/lib/release-notes/generate";
import { parseGitLog, formatCommitLogForPrompt } from "@/lib/release-notes/git-log";
import {
  buildReleaseNotesUserPrompt,
  RELEASE_NOTES_SYSTEM_PROMPT,
} from "@/lib/release-notes/prompts";
import { getOrGenerateReleaseNotes } from "@/lib/release-notes/service";
import type { ReleaseNotesCachePayload } from "@/lib/schemas/release-notes";

describe("releaseNotesCacheKey", () => {
  test("keys on the SHA pair, not version labels", () => {
    expect(
      releaseNotesCacheKey({
        fromSha: "abc123def",
        toSha: "fed987cba",
      })
    ).toBe("abc123def:fed987cba");
  });

  test("normalizes case and whitespace", () => {
    expect(
      releaseNotesCacheKey({
        fromSha: "  ABC123  ",
        toSha: "Fed987",
      })
    ).toBe("abc123:fed987");
    expect(normalizeSha("AbC")).toBe("abc");
  });

  test("parseReleaseNotesCacheKey round-trips", () => {
    const key = releaseNotesCacheKey({ fromSha: "aaa", toSha: "bbb" });

    expect(parseReleaseNotesCacheKey(key)).toEqual({ fromSha: "aaa", toSha: "bbb" });
    expect(parseReleaseNotesCacheKey("nocolon")).toBeNull();
  });
});

describe("release notes prompt excludes user content", () => {
  test("system prompt grounds the model on commits only", () => {
    expect(RELEASE_NOTES_SYSTEM_PROMPT).toContain("commit list");
    expect(RELEASE_NOTES_SYSTEM_PROMPT).toMatch(/Do not invent/i);
  });

  test("user prompt is only the commit list between SHAs", () => {
    const prompt = buildReleaseNotesUserPrompt({
      fromSha: "aaa111",
      toSha: "bbb222",
      fromVersion: "0.14.0",
      toVersion: "0.14.1",
      commitLog: "- aaa Add release notes page\n  Paths: app/release-notes/page.tsx",
    });

    expect(prompt).toContain("Public git commits");
    expect(prompt).toContain("app/release-notes/page.tsx");
    expect(prompt).not.toMatch(/"role"\s*:\s*"user"/i);
    expect(prompt).not.toMatch(/chat history:/i);
    expect(prompt).not.toMatch(/mem0/i);
    expect(assertPromptExcludesUserContent(prompt)).toBe(true);
  });
});

describe("parseGitLog", () => {
  test("attaches name-only paths to the preceding commit", () => {
    const raw = [
      `aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\x1fBump patch\x1f\x1e`,
      `\npackage.json\n\n`,
      `bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\x1fMerge PR\x1fBody line\x1e`,
      `\napp/page.tsx\nlib/x.ts\n`,
    ].join("");

    const commits = parseGitLog(raw);

    expect(commits).toHaveLength(2);
    expect(commits[0]?.paths).toEqual(["package.json"]);
    expect(commits[1]?.subject).toBe("Merge PR");
    expect(commits[1]?.body).toBe("Body line");
    expect(commits[1]?.paths).toEqual(["app/page.tsx", "lib/x.ts"]);
  });
});

describe("getOrGenerateReleaseNotes", () => {
  const fromSha = "a".repeat(40);
  const toSha = "b".repeat(40);
  const range = {
    fromSha,
    toSha,
    fromVersion: "0.14.0",
    toVersion: "0.14.1",
    fragments: [],
    incomplete: true,
    commits: [
      { sha: toSha, subject: "Find saved chats", body: "Search by title", paths: ["app/page.tsx"] },
    ],
  };
  const evidence = { sha: toSha, quote: "Find saved chats" };
  const notes = {
    headline: "Find saved chats",
    summary: "Search by title.",
    evidence: [evidence],
    highlights: [{ title: "Search", detail: "Search by title.", evidence }],
  };
  const generated = { notes, model: "test" };
  const cached: ReleaseNotesCachePayload = {
    fromSha,
    toSha,
    fromVersion: range.fromVersion,
    toVersion: range.toVersion,
    commitCount: 1,
    ...generated,
    generatedAt: "2026-09-26T00:00:00.000Z",
  };

  test("lazy generation joins concurrent requests and rechecks cached evidence", async () => {
    let row: ReleaseNotesCachePayload | null = null;
    const generate = mock(async () => generated);
    const deps = {
      getCached: async () => row,
      generate,
      upsertCached: mock(async (payload: ReleaseNotesCachePayload) => {
        row = payload;

        return { error: null };
      }),
    };

    expect(generate).not.toHaveBeenCalled();
    const load = () => getOrGenerateReleaseNotes(range, deps);
    const [first, second] = await Promise.all([load(), load()]);

    expect(first).toMatchObject({ status: "ok", cached: false });
    expect(second).toEqual(first);
    expect(await load()).toMatchObject({ status: "ok", cached: true });
    expect(generate).toHaveBeenCalledTimes(1);
    expect(deps.upsertCached).toHaveBeenCalledTimes(1);
    expect(formatCommitLogForPrompt(range.commits)).toContain(toSha);
  });

  test("discards old cache shapes, stale labels, counts, revisions and out-of-range sources", async () => {
    for (const override of [
      { notes: { ...notes, evidence: undefined } },
      { toSha: fromSha },
      { fromVersion: "0.10.0" },
      { commitCount: 3 },
      { notes: { ...notes, evidence: [{ ...evidence, sha: fromSha }] } },
    ]) {
      const result = await getOrGenerateReleaseNotes(range, {
        getCached: async () => ({ ...cached, ...override }) as ReleaseNotesCachePayload,
        generate: async () => generated,
        upsertCached: async () => ({ error: null }),
      });

      expect(result).toMatchObject({ status: "ok", cached: false });
    }
  });

  test("rejects invented evidence, mismatched highlight revisions and model failures before writing", async () => {
    const upsertCached = mock(async () => ({ error: null }));

    for (const generate of [
      async () => ({
        ...generated,
        notes: { ...notes, evidence: [{ ...evidence, quote: "Imaginary change" }] },
      }),
      async () => ({
        ...generated,
        notes: {
          ...notes,
          highlights: [{ ...notes.highlights[0], evidence: { ...evidence, sha: fromSha } }],
        },
      }),
      async () => {
        throw new Error("offline");
      },
    ]) {
      expect(
        await getOrGenerateReleaseNotes(range, {
          getCached: async () => null,
          generate,
          upsertCached,
        })
      ).toMatchObject({ status: "empty" });
    }
    expect(upsertCached).not.toHaveBeenCalled();
  });

  test("an absent or mismatched log cannot be rescued by stale cache", async () => {
    const getCached = mock(async () => cached);

    for (const commits of [[], [{ ...range.commits[0], sha: fromSha }]]) {
      expect(await getOrGenerateReleaseNotes({ ...range, commits }, { getCached })).toMatchObject({
        status: "empty",
      });
    }
    expect(getCached).not.toHaveBeenCalled();
  });
});
