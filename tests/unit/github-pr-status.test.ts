import { describe, expect, test } from "bun:test";

import { githubMainChatAccess } from "@/lib/github/access";
import { loadGithubReadSettings } from "@/lib/github/policy";
import { summarizeChecks, summarizeReviews } from "@/lib/github/pr-status";
import { createGithubReadClient, GithubApiError } from "@/lib/github/read-client";
import { compileChatTools } from "@/lib/llm/compile-chat-tools";
import { createGithubReadTools } from "@/lib/llm/github-tools";
import { redactGithubError } from "@/lib/llm/github/execute";

const options = { toolCallId: "test", messages: [] };
const SHA = "a".repeat(40);

const page = <T>(items: T[], truncated = false) => ({ items, truncated });
const run = (conclusion: string | null, status = "completed") => ({
  name: `check-${conclusion}`,
  status,
  conclusion,
});

describe("check and review verdicts", () => {
  test.each([
    ["passing", page([run("success"), run("skipped")]), page([])],
    ["failing", page([run("failure")]), { unavailable: "403" }],
    ["failing", page([run("success")]), page([{ context: "vercel", state: "error" }])],
    ["pending", page([run(null, "in_progress")]), page([])],
    ["pending", page([]), page([{ context: "vercel", state: "pending" }])],
    ["none", page([]), page([])],
    ["unknown", { unavailable: "403" }, page([{ context: "vercel", state: "success" }])],
    ["unknown", page([run("success")], true), page([])],
    ["unknown", page([run(null)]), page([])],
  ] as const)("is %s", (verdict, checks, statuses) => {
    expect(summarizeChecks(checks, statuses).verdict).toBe(verdict);
  });

  test("keeps each reviewer's latest decision", () => {
    const review = (author: string, state: string, day: number) => ({
      author,
      state,
      submittedAt: `2026-12-0${day}T00:00:00Z`,
    });

    expect(
      summarizeReviews(
        page([
          review("kai", "CHANGES_REQUESTED", 1),
          review("kai", "APPROVED", 2),
          review("kai", "COMMENTED", 3),
        ])
      )
    ).toMatchObject({ summary: "approved", approvedBy: ["kai"] });
    expect(summarizeReviews(page([])).summary).toBe("no_decision");
    expect(summarizeReviews({ unavailable: "403" }).summary).toBe("unknown");
  });
});

/** A GitHub that answers from a table, through the real read client. */
function fakeGithub(args: { authors?: string[]; checksStatus?: number } = {}) {
  const authors = args.authors ?? ["alex"];
  const paths: string[] = [];
  const pull = (number: number) => ({
    number,
    title: `PR ${number}`,
    state: "open",
    user: { login: authors[number - 1] },
    html_url: `https://github.com/acme/widgets/pull/${number}`,
    head: { sha: SHA, ref: "feature" },
    base: { ref: "develop" },
    mergeable: null,
    mergeable_state: "unknown",
  });
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  const fetchImpl = (async (input: string | URL | Request) => {
    const { pathname } = new URL(String(input));

    paths.push(pathname);
    if (pathname.endsWith("/pulls")) return json(authors.map((_, index) => pull(index + 1)));
    if (pathname.endsWith("/reviews")) return json([]);
    if (pathname.endsWith("/check-runs")) {
      return args.checksStatus
        ? json({ message: "Resource not accessible" }, args.checksStatus)
        : json({ total_count: 1, check_runs: [run("success")] });
    }
    if (pathname.endsWith("/status")) return json({ total_count: 0, statuses: [] });

    return json(pull(Number(pathname.split("/").at(-1))));
  }) as typeof fetch;

  return { paths, fetchImpl };
}

function statusTool(
  github: ReturnType<typeof fakeGithub>,
  overrides: { limit?: number; username?: string | null } = {}
) {
  let used = 0;

  return createGithubReadTools({
    sbUserId: "user-1",
    loadGithubUsername: async () => overrides.username ?? null,
    deps: {
      loadSettings: () => loadGithubReadSettings({ GITHUB_READ_ALLOWLIST: "acme/widgets" } as never),
      checkRateLimit: async () => ({ success: ++used <= (overrides.limit ?? 100) }),
      createClient: (token) => createGithubReadClient({ token, fetchImpl: github.fetchImpl }),
    },
  }).github_pr_status!;
}

const repo = { owner: "acme", repo: "widgets" };

describe("github_pr_status", () => {
  test("reports head SHA, read time, checks and unknown mergeability", async () => {
    const github = fakeGithub();
    const result = await statusTool(github).execute!({ ...repo, number: 1 }, options);

    expect(result).toMatchObject({
      ok: true,
      fetchedAt: expect.any(String),
      pulls: [
        {
          number: 1,
          headSha: SHA,
          checks: { verdict: "passing", total: 1 },
          reviews: { summary: "no_decision" },
          mergeable: "unknown",
        },
      ],
    });
    expect(github.paths).toContain(`/repos/acme/widgets/commits/${SHA}/check-runs`);
  });

  test("never reports green when check runs cannot be read", async () => {
    const result = await statusTool(fakeGithub({ checksStatus: 403 })).execute!(
      { ...repo, number: 1 },
      options
    );

    expect(result).toMatchObject({ pulls: [{ checks: { verdict: "unknown" } }] });
    expect(JSON.stringify(result)).toContain("HTTP 403");
  });

  test("filters to the connected username, and says so when there is none", async () => {
    const github = fakeGithub({ authors: ["alex", "bot"] });

    expect(
      await statusTool(github, { username: "Alex" }).execute!({ ...repo, mine: true }, options)
    ).toMatchObject({ ok: true, pulls: [{ number: 1 }], notChecked: [] });
    expect(
      await statusTool(github).execute!({ ...repo, mine: true }, options)
    ).toMatchObject({ ok: false, code: "not_configured" });
  });

  test("caps the pull requests it inspects and stops at the rate limit", async () => {
    const authors = Array.from({ length: 7 }, () => "alex");

    expect(
      await statusTool(fakeGithub({ authors })).execute!(repo, options)
    ).toMatchObject({ notChecked: [6, 7] });
    expect(
      await statusTool(fakeGithub({ authors }), { limit: 2 }).execute!(repo, options)
    ).toMatchObject({ pulls: [{}, {}], notChecked: [3, 4, 5, 6, 7] });
  });

  test("reads nothing outside the allowlist", async () => {
    const github = fakeGithub();

    expect(
      await statusTool(github).execute!({ owner: "other", repo: "private", number: 1 }, options)
    ).toMatchObject({ ok: false, code: "not_allowlisted" });
    expect(github.paths).toEqual([]);
  });

  test("surfaces a GitHub failure", async () => {
    const tools = createGithubReadTools({
      sbUserId: "user-1",
      deps: {
        loadSettings: () => ({ enabled: true, token: null, allowAny: true, repos: new Set() }),
        checkRateLimit: async () => ({ success: true }),
        createClient: () =>
          ({
            pull: async () => {
              throw new GithubApiError(404, "Not Found");
            },
          }) as never,
      },
    });

    expect(await tools.github_pr_status!.execute!({ ...repo, number: 9 }, options)).toEqual({
      ok: false,
      code: "github_error",
      error: "Not Found",
    });
  });

  test("rejects an invalid pull request number without calling GitHub", async () => {
    const github = fakeGithub();

    expect(
      await statusTool(github).execute!({ ...repo, number: 0 }, options)
    ).toMatchObject({ ok: false, code: "invalid_input" });
    expect(github.paths).toEqual([]);
  });

  test("never returns the deployment token in an error", async () => {
    const token = "ghp_" + "leak".repeat(9);
    const tools = createGithubReadTools({
      sbUserId: "user-1",
      deps: {
        canUseDeploymentToken: async () => true,
        loadSettings: () => ({
          enabled: true,
          token,
          allowAny: true,
          repos: new Set(),
        }),
        checkRateLimit: async () => ({ success: true }),
        createClient: () =>
          ({
            pull: async () => {
              throw new GithubApiError(401, `Bad credentials for Bearer ${token}`);
            },
          }) as never,
      },
    });
    const result = await tools.github_pr_status!.execute!({ ...repo, number: 1 }, options);

    expect(result).toMatchObject({ ok: false, code: "github_error" });
    expect(JSON.stringify(result)).not.toContain(token);
    expect(JSON.stringify(result)).toContain("[REDACTED]");
    expect(redactGithubError(`Authorization: Bearer ${token}`, token)).toBe(
      "Authorization: Bearer [REDACTED]"
    );
  });
});

describe("main chat GitHub access", () => {
  const loadSettings = () =>
    loadGithubReadSettings({ GITHUB_READ_ALLOWLIST: "acme/widgets" } as never);
  const allowed = {
    loadSettings,
    isAdmin: async () => true,
    loadUsername: async () => "alex",
  };

  test("without a GitHub connection, the deployment path needs configuration, an admin and a username", async () => {
    expect(await githubMainChatAccess("p1", allowed)).toEqual({
      username: "alex",
      repos: ["acme/widgets"],
    });

    for (const override of [
      { loadSettings: () => loadGithubReadSettings({} as never) },
      { isAdmin: async () => false },
      { loadUsername: async () => null },
      {
        isAdmin: async () => {
          throw new Error("down");
        },
      },
    ]) {
      expect(await githubMainChatAccess("p1", { ...allowed, ...override })).toBeNull();
    }
    expect(await githubMainChatAccess("", allowed)).toBeNull();
  });

  test("an unconnected ordinary user's main chat gets no GitHub tools; Arcadia keeps all five", async () => {
    const main = await compileChatTools({ useSearch: false, useMemory: false, sbUserId: "user-1" });
    const arcadia = await compileChatTools({
      useSearch: false,
      useMemory: false,
      experience: "arcadia",
      sbUserId: "user-1",
    });

    expect(Object.keys(main.tools).filter((name) => name.startsWith("github_"))).toEqual([]);
    expect(Object.keys(arcadia.tools).filter((name) => name.startsWith("github_")).sort()).toEqual([
      "github_pr_status",
      "github_pull_requests",
      "github_read_file",
      "github_recent_commits",
      "github_repo_overview",
    ]);
  });
});
