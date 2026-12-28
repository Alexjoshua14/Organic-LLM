import type { GithubConnection } from "@/lib/github/connection";

import { createLogger } from "@/lib/logger";
import { GithubAppError } from "@/lib/github/app/api";
import { GithubApiError, type GithubReadClient } from "@/lib/github/read-client";
import {
  GITHUB_LIST_CAPS,
  GITHUB_UNTRUSTED_NOTE,
  githubRepoAllowed,
  parseGithubName,
  parseGithubPath,
  parseGithubRef,
  type GithubFidelityRequest,
  type GithubReadSettings,
} from "@/lib/github/policy";
import { summarizeChecks, summarizeReviews } from "@/lib/github/pr-status";
import { sanitizeUntrustedText } from "@/lib/security/external-content/untrusted";
import {
  presentRepositoryText,
  type GithubPresentation,
  type PresentRepositoryDeps,
} from "@/lib/llm/github/present";

const logger = createLogger("lib/llm/github/execute.ts");

export type GithubToolFailure = {
  ok: false;
  code: "not_configured" | "not_allowlisted" | "rate_limited" | "invalid_input" | "github_error";
  error: string;
};

export type GithubExecuteDeps = PresentRepositoryDeps & {
  userId: string;
  loadSettings: () => GithubReadSettings;
  /** A legacy token connection (read until reconnect or purge). */
  loadConnection?: (owner: string) => Promise<GithubConnection | null>;
  /** A per-read App token for `owner/repo`, or null when no installation covers it. */
  resolveAppAccess?: (
    profileId: string,
    owner: string,
    repo: string
  ) => Promise<{ token: string; login: string } | null>;
  canUseDeploymentToken?: (owner: string) => Promise<boolean>;
  checkRateLimit: (userId: string) => Promise<{ success: boolean; error?: string }>;
  createClient: (token: string | null) => GithubReadClient;
};

const NOTE = GITHUB_UNTRUSTED_NOTE;

/** When GitHub was read, so a claim built on the result can cite it. */
const readAt = () => new Date().toISOString();

/** Transport and API errors must never echo the deployment token back to the model. */
export function redactGithubError(message: string, token?: string | null): string {
  let text = message;

  if (token) text = text.split(token).join("[REDACTED]");

  return text
    .replace(/Bearer\s+[^\s"'<>]+/gi, "Bearer [REDACTED]")
    .replace(/\b(?:gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "[REDACTED]")
    .slice(0, 300);
}

function failure(error: unknown, token?: string | null): GithubToolFailure {
  const raw =
    error instanceof GithubApiError
      ? error.message
      : error instanceof Error
        ? error.message
        : "GitHub read failed";

  return { ok: false, code: "github_error", error: redactGithubError(raw, token) };
}

async function openClient(
  deps: GithubExecuteDeps,
  ownerRaw: string,
  repoRaw: string
): Promise<
  | { client: GithubReadClient; owner: string; repo: string; token: string | null; login?: string }
  | GithubToolFailure
> {
  const owner = parseGithubName(ownerRaw);
  const repo = parseGithubName(repoRaw);

  if (!owner || !repo) {
    return {
      ok: false,
      code: "invalid_input",
      error: "owner and repo must be GitHub name segments.",
    };
  }

  const settings = deps.loadSettings();
  const unavailable: GithubToolFailure = {
    ok: false,
    code: "github_error",
    error: "GitHub connection unavailable. Check Settings → Connectors.",
  };
  // Every path below may call GitHub, so the budget is checked first.
  const limit = await deps.checkRateLimit(deps.userId);

  if (!limit.success) {
    return {
      ok: false,
      code: "rate_limited",
      error: limit.error ?? "Too many GitHub reads.",
    };
  }

  // 1. The GitHub App: a read-only token minted for this one repository, from the installation
  //    that owns it, after checking the user can see the repository.
  try {
    const access = await deps.resolveAppAccess?.(deps.userId, owner, repo);

    if (access) {
      return {
        client: deps.createClient(access.token),
        owner,
        repo,
        token: access.token,
        login: access.login,
      };
    }
  } catch (error) {
    // None of these fall back: the App answered for this owner, or couldn't be asked.
    if (error instanceof GithubAppError) {
      switch (error.code) {
        case "reconnect":
          return {
            ok: false,
            code: "github_error",
            error: "GitHub needs reconnecting. Reconnect in Settings → Connectors.",
          };
        case "not_selected":
        case "not_found":
          return {
            ok: false,
            code: "not_allowlisted",
            error: `Organic can't read ${owner}/${repo} through your GitHub connection. Check the name, or choose the repository with Change repos in Settings → Connectors.`,
          };
        case "moved":
          return {
            ok: false,
            code: "github_error",
            error: `${owner}/${repo} was renamed or moved on GitHub. Use its current name.`,
          };
        case "suspended":
          return {
            ok: false,
            code: "github_error",
            error: `Organic is suspended for ${owner} on GitHub. Its owner can unsuspend it in GitHub's installed apps.`,
          };
        case "rate_limited":
          return {
            ok: false,
            code: "rate_limited",
            error: "GitHub's rate limit was reached. Try again in a few minutes.",
          };
        default:
          return unavailable;
      }
    }
    // Organic's own store failed (for example before its migration is applied). That says
    // nothing about this user's GitHub, so fall through: step 3 stays admin-gated as before.
  }

  // 2. A legacy token connection, only for the repositories it was saved with, until the user
  //    reconnects with the App or it is purged.
  let legacy: GithubConnection | null = null;

  try {
    legacy = (await deps.loadConnection?.(deps.userId)) ?? null;
  } catch {
    legacy = null;
  }
  if (legacy?.repos.includes((owner + "/" + repo).toLowerCase())) {
    return {
      client: deps.createClient(legacy.token),
      owner,
      repo,
      token: legacy.token,
      login: legacy.login,
    };
  }

  // 3. The deployment allowlist: admins only when it carries a token.
  if (!settings.enabled) {
    return {
      ok: false,
      code: "not_configured",
      error: "Connect GitHub in Settings → Connectors, then choose repositories on GitHub.",
    };
  }
  if (
    !githubRepoAllowed(settings, owner, repo) ||
    (settings.token &&
      deps.canUseDeploymentToken &&
      !(await deps.canUseDeploymentToken(deps.userId).catch(() => false)))
  ) {
    return {
      ok: false,
      code: "not_allowlisted",
      error:
        "This repository isn't in your GitHub connection. Choose it on GitHub with Change repos in Settings → Connectors.",
    };
  }

  return {
    client: deps.createClient(settings.token),
    owner,
    repo,
    token: settings.token,
  };
}

function refOrFailure(ref: string | undefined): string | undefined | GithubToolFailure {
  const parsed = parseGithubRef(ref);

  if (parsed === null) {
    return { ok: false, code: "invalid_input", error: "ref contains unsupported characters." };
  }

  return parsed;
}

function isFailure(value: unknown): value is GithubToolFailure {
  return Boolean(
    value && typeof value === "object" && "ok" in value && (value as { ok: boolean }).ok === false
  );
}

export async function executeGithubRepoOverview(
  input: { owner: string; repo: string; ref?: string },
  deps: GithubExecuteDeps
) {
  const opened = await openClient(deps, input.owner, input.repo);

  if (isFailure(opened)) return opened;

  const ref = refOrFailure(input.ref);

  if (isFailure(ref)) return ref;

  try {
    const repo = await opened.client.repo(opened.owner, opened.repo);
    const entries = await opened.client.rootEntries(
      opened.owner,
      opened.repo,
      ref ?? repo.defaultBranch
    );
    const capped = entries.slice(0, GITHUB_LIST_CAPS.directoryEntries);

    logger.log("overview", "read repository", {
      event: "github_overview",
    });

    return {
      ok: true as const,
      kind: "github_repo_overview" as const,
      fetchedAt: readAt(),
      repo: repo.fullName,
      description: repo.description ? sanitizeUntrustedText(repo.description, 500) : null,
      defaultBranch: repo.defaultBranch,
      private: repo.private,
      htmlUrl: repo.htmlUrl,
      language: repo.language,
      pushedAt: repo.pushedAt,
      ref: ref ?? repo.defaultBranch,
      entries: capped.map((entry) => ({
        path: entry.path,
        type: entry.type,
        size: entry.size,
      })),
      truncated: entries.length > capped.length,
      note: NOTE,
    };
  } catch (error) {
    return failure(error, opened.token);
  }
}

export async function executeGithubRecentCommits(
  input: {
    owner: string;
    repo: string;
    ref?: string;
    limit?: number;
    question?: string;
    fidelity?: GithubFidelityRequest;
  },
  deps: GithubExecuteDeps
) {
  const opened = await openClient(deps, input.owner, input.repo);

  if (isFailure(opened)) return opened;

  const ref = refOrFailure(input.ref);

  if (isFailure(ref)) return ref;

  const limit = Math.min(Math.max(input.limit ?? 10, 1), GITHUB_LIST_CAPS.commits);

  try {
    const commits = await opened.client.commits(opened.owner, opened.repo, ref, limit);
    const blob = commits
      .map((commit) => `${commit.sha.slice(0, 7)} ${commit.subject}\n${commit.body}`)
      .join("\n\n");
    const question = input.question?.trim() || "What landed in these commits?";
    const presentation = await presentRepositoryText(
      {
        question,
        path: "commits",
        text: blob,
        requested: input.fidelity ?? "auto",
      },
      deps
    );

    logger.log("commits", "read commits", {
      event: "github_commits",
      count: commits.length,
      router: presentation.router,
    });

    return {
      ok: true as const,
      kind: "github_commits" as const,
      fetchedAt: readAt(),
      repo: `${opened.owner}/${opened.repo}`,
      ref: ref ?? null,
      commits: commits.map((commit) => ({
        sha: commit.sha,
        url: commit.url,
        date: commit.date,
        author: commit.author,
        subject: sanitizeUntrustedText(commit.subject, 200),
      })),
      ...publicPresentation(presentation),
    };
  } catch (error) {
    return failure(error, opened.token);
  }
}

export async function executeGithubPullRequests(
  input: {
    owner: string;
    repo: string;
    state?: "open" | "closed" | "all";
    number?: number;
    limit?: number;
    question?: string;
    fidelity?: GithubFidelityRequest;
  },
  deps: GithubExecuteDeps
) {
  const opened = await openClient(deps, input.owner, input.repo);

  if (isFailure(opened)) return opened;

  try {
    if (input.number !== undefined) {
      if (!Number.isInteger(input.number) || input.number < 1) {
        return {
          ok: false,
          code: "invalid_input",
          error: "Pull request number must be a positive integer.",
        };
      }

      const pull = await opened.client.pull(opened.owner, opened.repo, input.number);
      const files = await opened.client.pullFiles(opened.owner, opened.repo, input.number);
      const blob = [
        `#${pull.number} ${pull.title}`,
        pull.body,
        ...files.map(
          (file) =>
            `## ${file.filename} (${file.status}) +${file.additions} -${file.deletions}\n${file.patch ?? "(no patch)"}`
        ),
      ].join("\n\n");
      const presentation = await presentRepositoryText(
        {
          question: input.question?.trim() || "What does this pull request change?",
          path: `pull/${pull.number}`,
          text: blob,
          requested: input.fidelity ?? "auto",
        },
        deps
      );

      logger.log("pull", "read pull request", {
        event: "github_pull",
        router: presentation.router,
      });

      return {
        ok: true as const,
        kind: "github_pull" as const,
        fetchedAt: readAt(),
        headSha: pull.headSha,
        repo: `${opened.owner}/${opened.repo}`,
        number: pull.number,
        title: sanitizeUntrustedText(pull.title, 300),
        state: pull.state,
        draft: pull.draft,
        author: pull.author,
        url: pull.url,
        files: files.map((file) => ({
          filename: file.filename,
          status: file.status,
          additions: file.additions,
          deletions: file.deletions,
        })),
        ...publicPresentation(presentation),
      };
    }

    const limit = Math.min(Math.max(input.limit ?? 8, 1), GITHUB_LIST_CAPS.pulls);
    const pulls = await opened.client.pulls(
      opened.owner,
      opened.repo,
      input.state ?? "open",
      limit
    );
    const listText = pulls
      .map((pull) => `#${pull.number} [${pull.state}] ${pull.title}\n${pull.body.slice(0, 400)}`)
      .join("\n\n");
    const presentation =
      input.question && input.question.trim().length > 0
        ? await presentRepositoryText(
            {
              question: input.question,
              path: "pulls",
              text: listText,
              requested: input.fidelity ?? "summary",
            },
            deps
          )
        : null;

    logger.log("pulls", "listed pull requests", {
      event: "github_pulls",
      count: pulls.length,
    });

    return {
      ok: true as const,
      kind: "github_pulls" as const,
      fetchedAt: readAt(),
      repo: `${opened.owner}/${opened.repo}`,
      state: input.state ?? "open",
      pulls: pulls.map((pull) => ({
        number: pull.number,
        title: sanitizeUntrustedText(pull.title, 300),
        state: pull.state,
        draft: pull.draft,
        author: pull.author,
        url: pull.url,
        updatedAt: pull.updatedAt,
        headSha: pull.headSha,
      })),
      ...(presentation ? publicPresentation(presentation) : { note: NOTE }),
    };
  } catch (error) {
    return failure(error, opened.token);
  }
}

export async function executeGithubReadFile(
  input: {
    owner: string;
    repo: string;
    path: string;
    ref?: string;
    question?: string;
    fidelity?: GithubFidelityRequest;
  },
  deps: GithubExecuteDeps
) {
  const path = parseGithubPath(input.path);

  if (!path) {
    return {
      ok: false,
      code: "invalid_input",
      error: "path must be a repository-relative file path.",
    };
  }

  const ref = refOrFailure(input.ref);

  if (isFailure(ref)) return ref;

  const opened = await openClient(deps, input.owner, input.repo);

  if (isFailure(opened)) return opened;

  try {
    const contents = await opened.client.contents(opened.owner, opened.repo, path, ref);

    if (contents.kind === "directory") {
      return {
        ok: true as const,
        kind: "github_directory" as const,
        fetchedAt: readAt(),
        repo: `${opened.owner}/${opened.repo}`,
        path: contents.path,
        ref: ref ?? null,
        entries: contents.entries,
        truncated: contents.truncated,
        note: NOTE,
      };
    }

    const presentation = await presentRepositoryText(
      {
        question: input.question?.trim() || "What does this file do?",
        path: contents.path,
        text: contents.text,
        requested: input.fidelity ?? "auto",
      },
      deps
    );

    logger.log("file", "read file", {
      event: "github_file",
      router: presentation.router,
      fidelity: presentation.fidelity,
    });

    return {
      ok: true as const,
      kind: "github_file" as const,
      fetchedAt: readAt(),
      repo: `${opened.owner}/${opened.repo}`,
      path: contents.path,
      ref: ref ?? null,
      htmlUrl: contents.htmlUrl,
      size: contents.size,
      ...publicPresentation(presentation),
    };
  } catch (error) {
    return failure(error, opened.token);
  }
}

async function readSource<T>(read: Promise<T>): Promise<T | { unavailable: string }> {
  try {
    return await read;
  } catch (error) {
    const status = error instanceof GithubApiError ? error.status : 0;

    return {
      unavailable:
        status === 403 || status === 404
          ? `the GitHub connection cannot read them (HTTP ${status})`
          : "GitHub did not return them",
    };
  }
}

async function readPullStatus(
  client: GithubReadClient,
  owner: string,
  repo: string,
  number: number
) {
  const pull = await client.pull(owner, repo, number);
  const missing = { unavailable: "the pull request has no head commit" };
  const [checkRuns, statuses, reviews] = await Promise.all([
    pull.headSha ? readSource(client.checkRuns(owner, repo, pull.headSha)) : missing,
    pull.headSha ? readSource(client.commitStatuses(owner, repo, pull.headSha)) : missing,
    readSource(client.reviews(owner, repo, number)),
  ]);
  const checks = summarizeChecks(checkRuns, statuses);
  const clean = (name: string) => sanitizeUntrustedText(name, 120);

  return {
    number: pull.number,
    title: sanitizeUntrustedText(pull.title, 300),
    url: pull.url,
    author: pull.author,
    state: pull.merged ? "merged" : pull.state,
    draft: pull.draft,
    headSha: pull.headSha,
    headRef: pull.headRef,
    baseRef: pull.baseRef,
    checks: { ...checks, failed: checks.failed.map(clean), pending: checks.pending.map(clean) },
    reviews: summarizeReviews(reviews),
    mergeable: pull.mergeable === null ? "unknown" : pull.mergeable ? "yes" : "conflicts",
    mergeableState: pull.mergeableState ?? "unknown",
  };
}

export async function executeGithubPrStatus(
  input: { owner: string; repo: string; number?: number; mine?: boolean },
  deps: GithubExecuteDeps & { loadGithubUsername: (userId: string) => Promise<string | null> }
) {
  if (input.number !== undefined && (!Number.isInteger(input.number) || input.number < 1)) {
    return {
      ok: false,
      code: "invalid_input",
      error: "Pull request number must be a positive integer.",
    };
  }

  const opened = await openClient(deps, input.owner, input.repo);

  if (isFailure(opened)) return opened;

  const { client, owner, repo } = opened;

  try {
    let numbers = input.number === undefined ? [] : [input.number];
    let listMayBeIncomplete = false;

    if (input.number === undefined) {
      let username: string | null = null;

      if (input.mine) {
        username = opened.login ?? (await deps.loadGithubUsername(deps.userId).catch(() => null));
        if (!username) {
          return {
            ok: false,
            code: "not_configured",
            error:
              "No connected GitHub username to filter by. Add one in Settings → Connectors, or ask for all open pull requests.",
          };
        }
      }

      const open = await client.pulls(owner, repo, "open", GITHUB_LIST_CAPS.pulls);

      listMayBeIncomplete = open.length >= GITHUB_LIST_CAPS.pulls;
      numbers = open
        .filter((pull) => !username || pull.author?.toLowerCase() === username.toLowerCase())
        .map((pull) => pull.number);
    }

    const pulls: Awaited<ReturnType<typeof readPullStatus>>[] = [];

    for (const number of numbers.slice(0, GITHUB_LIST_CAPS.statusPulls)) {
      // Each pull request costs several reads, so each one after the first is rate limited too.
      if (pulls.length > 0 && !(await deps.checkRateLimit(deps.userId)).success) break;
      pulls.push(await readPullStatus(client, owner, repo, number));
    }

    logger.log("status", "read pull request status", {
      event: "github_pr_status",
      count: pulls.length,
    });

    return {
      ok: true as const,
      kind: "github_pr_status" as const,
      repo: `${owner}/${repo}`,
      fetchedAt: readAt(),
      pulls,
      notChecked: numbers.slice(pulls.length),
      listMayBeIncomplete,
      note: NOTE,
    };
  } catch (error) {
    return failure(error, opened.token);
  }
}

function publicPresentation(presentation: GithubPresentation) {
  return {
    fidelity: presentation.fidelity,
    distiller: presentation.distiller,
    router: presentation.router,
    truncated: presentation.truncated,
    text: presentation.text,
    note: presentation.note,
  };
}
