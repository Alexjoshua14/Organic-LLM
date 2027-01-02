import "server-only";

import type { GithubConnection } from "@/lib/github/connection";

import { githubConnectionStore } from "@/lib/connectors/github-connection-store";
import { isProfileUuid } from "@/lib/connectors/repo-utils";
import { isAdminProfile } from "@/lib/admin/read-admin-profile";
import { loadUserConnectorsProfile } from "@/lib/connectors/user-connectors-store";
import { githubAppAccounts } from "@/lib/github/app/service";
import { loadGithubReadSettings, type GithubReadSettings } from "@/lib/github/policy";
import { createLogger } from "@/lib/logger";
import { normalizeGithubUsername } from "@/lib/schemas/user-connectors";

const logger = createLogger("lib/github/access.ts");

export type GithubMainChatAccess = {
  username: string;
  /** Allowlisted `owner/repo` names; empty when the deployment allows any, or for the App. */
  repos: string[];
  /** Accounts and organizations the GitHub App is installed on and linked for this user. */
  accounts?: string[];
};

export type GithubAccessDeps = {
  loadAppAccounts?: (profileId: string) => Promise<{ login: string; accounts: string[] } | null>;
  loadConnection?: (profileId: string) => Promise<GithubConnection | null>;
  loadSettings?: () => GithubReadSettings;
  isAdmin?: (profileId: string) => Promise<boolean>;
  loadUsername?: (profileId: string) => Promise<string | null>;
};

/** The handle saved under Settings → Connectors. It is self-declared, so never proof of access. */
export async function loadGithubUsername(profileId: string): Promise<string | null> {
  const profile = await loadUserConnectorsProfile(profileId);

  return normalizeGithubUsername(profile.githubUsername || profile.githubUrl) || null;
}

/** A legacy token connection, if one is still within its 14 days. */
export async function loadGitHubAccount(profileId: string): Promise<GithubConnection | null> {
  if (!isProfileUuid(profileId)) return null;
  const stored = await githubConnectionStore.load(profileId);

  return stored?.kind === "pat" ? stored.legacy.record : null;
}

export async function loadGithubAppAccounts(profileId: string) {
  if (!isProfileUuid(profileId)) return null;

  return githubAppAccounts(githubConnectionStore, profileId);
}

/**
 * Runs on every main-chat turn, so it reads only the database. Any user with a linked GitHub App
 * installation gets the tools; the deployment token path stays admin-only.
 */
export async function githubMainChatAccess(
  profileId: string,
  deps: GithubAccessDeps = {}
): Promise<GithubMainChatAccess | null> {
  const settings = (deps.loadSettings ?? loadGithubReadSettings)();

  if (!profileId.trim()) return null;

  // A failed connection lookup (for example before the migration is applied) falls through to
  // the admin-only deployment path below instead of hiding the tools from admins too.
  const app = await (deps.loadAppAccounts ?? loadGithubAppAccounts)(profileId).catch(() => null);

  if (app) return { username: app.login, repos: [], accounts: app.accounts };

  const account = await (deps.loadConnection ?? loadGitHubAccount)(profileId).catch(() => null);

  if (account) return { username: account.login, repos: account.repos };

  try {
    if (!settings.enabled) return null;
    if (!(await (deps.isAdmin ?? isAdminProfile)(profileId))) return null;

    const username = await (deps.loadUsername ?? loadGithubUsername)(profileId);

    if (!username) return null;

    return { username, repos: settings.allowAny ? [] : [...settings.repos] };
  } catch {
    logger.error("githubMainChatAccess", "GitHub access check unavailable");

    return null;
  }
}

export function githubMainChatInstructions(access: GithubMainChatAccess): string {
  const accounts = access.accounts?.length
    ? ` GitHub App installed on: ${access.accounts.map((login) => "@" + login).join(", ")}. Repositories the user chose there are readable; for others, suggest Change repos in Settings → Connectors.`
    : "";
  const repos = access.repos.length
    ? ` Repositories you can read: ${access.repos.join(", ")}.`
    : "";

  return `The user's connected GitHub username is ${access.username}.${accounts}${repos}`;
}
