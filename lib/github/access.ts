import "server-only";

import type { GithubConnection } from "@/lib/github/connection";

import { githubConnectionStore } from "@/lib/connectors/github-connection-store";
import { isProfileUuid } from "@/lib/connectors/repo-utils";
import { isAdminProfile } from "@/lib/admin/read-admin-profile";
import { loadUserConnectorsProfile } from "@/lib/connectors/user-connectors-store";
import { loadGithubReadSettings, type GithubReadSettings } from "@/lib/github/policy";
import { createLogger } from "@/lib/logger";
import { normalizeGithubUsername } from "@/lib/schemas/user-connectors";

const logger = createLogger("lib/github/access.ts");

export type GithubMainChatAccess = {
  username: string;
  /** Allowlisted `owner/repo` names; empty when the deployment allows any. */
  repos: string[];
};

export type GithubAccessDeps = {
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

/** A connector failure never authorizes a fallback to a more privileged credential. */
export async function loadGitHubAccount(profileId: string) {
  if (!isProfileUuid(profileId)) return null;

  return githubConnectionStore.get(profileId);
}

/** Keep the main-chat admin gate. A typed username only opts into deployment reads. */
export async function githubMainChatAccess(
  profileId: string,
  deps: GithubAccessDeps = {}
): Promise<GithubMainChatAccess | null> {
  const settings = (deps.loadSettings ?? loadGithubReadSettings)();

  if (!profileId.trim()) return null;

  try {
    if (!(await (deps.isAdmin ?? isAdminProfile)(profileId))) return null;

    const account = await (deps.loadConnection ?? loadGitHubAccount)(profileId);

    if (account) return { username: account.login, repos: account.repos };
    if (!settings.enabled) return null;

    const username = await (deps.loadUsername ?? loadGithubUsername)(profileId);

    if (!username) return null;

    return { username, repos: settings.allowAny ? [] : [...settings.repos] };
  } catch {
    logger.error("githubMainChatAccess", "GitHub access check unavailable");

    return null;
  }
}

export function githubMainChatInstructions(access: GithubMainChatAccess): string {
  const repos = access.repos.length
    ? ` Repositories you can read: ${access.repos.join(", ")}.`
    : "";

  return `The user's connected GitHub username is ${access.username}.${repos}`;
}
