import "server-only";

import { z } from "zod";

import { parseGithubName } from "@/lib/github/policy";

const ownerName = z.string().regex(/^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i);

const repoName = z
  .string()
  .trim()
  .max(140)
  .toLowerCase()
  .refine((value) => {
    const [owner, repo, ...extra] = value.split("/");

    return (
      extra.length === 0 &&
      ownerName.safeParse(owner).success &&
      !!repo &&
      repo.length <= 100 &&
      parseGithubName(repo) === repo
    );
  });

/**
 * A legacy token connection (COA-506, before the GitHub App). New ones can no longer be created:
 * existing rows are read until the user reconnects with the App, or for 14 days, then purged.
 */
export const githubConnection = z
  .object({
    token: z
      .string()
      .trim()
      .regex(/^github_pat_[a-zA-Z\d_]{30,240}$/),
    repos: z
      .array(repoName)
      .min(1)
      .max(10)
      .transform((names) => [...new Set(names)]),
    login: ownerName,
    verifiedAt: z.string().datetime(),
  })
  .strict();

export type GithubConnection = z.infer<typeof githubConnection>;

/** How long a legacy token row survives without a reconnect. */
export const GITHUB_LEGACY_TTL_MS = 14 * 24 * 60 * 60_000;
