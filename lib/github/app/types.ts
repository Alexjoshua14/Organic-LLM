import type { GithubUserTokens } from "@/lib/github/app/api";
import type { GithubConnection } from "@/lib/github/connection";

/** A user's App authorization. Tokens are only ever held decrypted in memory on the server. */
export type GithubAppAuthorization = {
  owner: string;
  githubUserId: number;
  login: string;
  /** New on every connect: a refresh from an older connection can never write into this one. */
  connectionId: string;
  /** Bumped on every token rotation; the compare in a rotation's UPDATE. */
  generation: number;
  tokens: GithubUserTokens;
  /** Set when an organization install was requested and awaits an owner's approval. */
  pendingOrgRequestAt: string | null;
};

/** A token connection saved before the App existed. Shown as "Reconnect"; purged after 14 days. */
export type GithubLegacyConnection = {
  owner: string;
  createdAt: string;
  record: GithubConnection;
};

export type GithubStoredConnection =
  | { kind: "app"; authorization: GithubAppAuthorization }
  | { kind: "pat"; legacy: GithubLegacyConnection };

/**
 * - active: linked, readable.
 * - suspended: suspended on GitHub; not readable until unsuspended.
 * - removed: gone from GitHub (webhook or reconcile); kept so the user sees what happened.
 * - unlinked: the user disconnected it in Organic. Reconcile leaves it alone; only an explicit
 *   Connect or Add organization relinks it.
 */
export type GithubInstallationStatus = "active" | "suspended" | "removed" | "unlinked";

export type GithubInstallationLink = {
  installationId: number;
  accountLogin: string;
  accountType: "User" | "Organization";
  status: GithubInstallationStatus;
  repoSelection: "all" | "selected" | null;
  repoCount: number | null;
  linkedAt: string;
};

export interface GithubConnectionStore {
  load(owner: string): Promise<GithubStoredConnection | null>;
  /** Replaces whatever the owner had (an older App authorization or a legacy token). */
  saveAuthorization(
    owner: string,
    value: Pick<GithubAppAuthorization, "githubUserId" | "login" | "tokens">
  ): Promise<GithubAppAuthorization>;
  /** Compare-and-swap rotation. Null when another writer won or the connection is gone. */
  rotateTokens(
    owner: string,
    expected: Pick<GithubAppAuthorization, "connectionId" | "generation">,
    tokens: GithubUserTokens
  ): Promise<GithubAppAuthorization | null>;
  setPendingOrgRequest(owner: string, at: string | null): Promise<void>;
  removeConnection(owner: string): Promise<void>;
  listLinks(owner: string): Promise<GithubInstallationLink[]>;
  saveLinks(owner: string, links: GithubInstallationLink[]): Promise<void>;
  removeLinks(owner: string): Promise<void>;
  /** Webhook writes, across every owner that linked the installation. */
  setStatusForInstallation(
    installationId: number,
    status: GithubInstallationStatus,
    only?: GithubInstallationStatus[]
  ): Promise<void>;
  setRepoCountForInstallation(
    installationId: number,
    repoSelection: "all" | "selected" | null,
    repoCount: number | null
  ): Promise<void>;
  ownersForGithubUser(githubUserId: number): Promise<string[]>;
}
