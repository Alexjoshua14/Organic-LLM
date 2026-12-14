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

export const githubConnectionInput = z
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
  })
  .strict();

export const githubConnection = githubConnectionInput.extend({
  login: ownerName,
  verifiedAt: z.string().datetime(),
});

export type GithubConnection = z.infer<typeof githubConnection>;
export type GithubConnectionStatus = Omit<GithubConnection, "token">;

export function connectionStatus({
  login,
  repos,
  verifiedAt,
}: GithubConnection): GithubConnectionStatus {
  return { login, repos, verifiedAt };
}
