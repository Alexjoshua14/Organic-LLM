import "server-only";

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
  loadSettings?: () => GithubReadSettings;
  isAdmin?: (profileId: string) => Promise<boolean>;
  loadUsername?: (profileId: string) => Promise<string | null>;
};

/** The handle saved under Settings → Connectors. It is self-declared, so never proof of access. */
export async function loadGithubUsername(profileId: string): Promise<string | null> {
  const profile = await loadUserConnectorsProfile(profileId);

  return normalizeGithubUsername(profile.githubUsername || profile.githubUrl) || null;
}

/**
 * Whether main chat may register the GitHub read tools for this user. All three must hold:
 * the deployment has GitHub read configured, the user is an admin, and they connected a GitHub
 * username. The read token is the deployment's and can reach private repositories, so a
 * connector setting anyone can fill in is an opt-in here, not the permission boundary.
 */
export async function githubMainChatAccess(
  profileId: string,
  deps: GithubAccessDeps = {}
): Promise<GithubMainChatAccess | null> {
  const settings = (deps.loadSettings ?? loadGithubReadSettings)();

  if (!settings.enabled || !profileId.trim()) return null;

  try {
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
  const repos = access.repos.length
    ? ` Repositories you can read: ${access.repos.join(", ")}.`
    : "";

  return `The user's connected GitHub username is ${access.username}.${repos}`;
}
