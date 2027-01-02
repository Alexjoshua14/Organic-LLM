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
 * - removed: gone from GitHub, or no longer visible to this user; kept so they see what happened.
 * - unlinked: the user disconnected it in Organic. Nothing relinks it except that account's own
 *   Reconnect, or an install of that account started in Organic.
 */
export type GithubInstallationStatus = "active" | "suspended" | "removed" | "unlinked";

export type GithubInstallationLink = {
  installationId: number;
  /** The GitHub account's numeric id, which survives renames and reinstalls. Null on old rows. */
  accountId: number | null;
  accountLogin: string;
  accountType: "User" | "Organization";
  status: GithubInstallationStatus;
  repoSelection: "all" | "selected" | null;
  repoCount: number | null;
  linkedAt: string;
};

/**
 * Read this before asking GitHub anything whose answer will be saved. The save names the revision
 * it started from and is refused if anything changed meanwhile.
 */
export type GithubGuard = {
  /** Bumped by every change to the user's links or connection, not by a token refresh. */
  revision: number;
  /** Bumped by Disconnect all. A sign-in started before it can't finish. */
  epoch: number;
  /** Bumped each time one account is disconnected. A Reconnect clicked before it lapses. */
  unlinks: number;
  /** Whose links are stored. Outlives a revoked grant; null after Disconnect all. */
  githubUserId: number | null;
};

/** Tokens that Organic no longer stores and should revoke on GitHub. */
export type GithubDiscardedTokens = {
  githubUserId: number;
  /** Null when the stored copy could not be opened. */
  tokens: GithubUserTokens | null;
  /**
   * Someone is still connected to the same GitHub account, so only this sign-in may be ended.
   * When false the store has announced a revoke of the whole grant: call `endRevocation` after it.
   */
  shared: boolean;
};

export type GithubSignInCommit =
  | {
      result: "ok";
      authorization: GithubAppAuthorization;
      /** The sign-in this one replaced. */
      replaced: GithubDiscardedTokens | null;
    }
  /** Something changed, or this GitHub account's grant is being ended. Read again and retry. */
  | { result: "conflict" }
  /** The user chose Disconnect all after starting this sign-in. */
  | { result: "superseded"; shared: boolean };

export interface GithubConnectionStore {
  guard(owner: string): Promise<GithubGuard>;
  load(owner: string): Promise<GithubStoredConnection | null>;
  listLinks(owner: string): Promise<GithubInstallationLink[]>;
  /** Replaces the owner's links. False when the revision or the connection changed. */
  commitLinks(
    owner: string,
    expected: { revision: number; connectionId: string },
    links: GithubInstallationLink[],
    options?: { clearPendingOrgRequest?: boolean }
  ): Promise<boolean>;
  /**
   * Saves a finished sign-in and its links together, replacing whatever the owner had.
   * `revocations` is the account's revocation serial from before its tokens were last seen working.
   */
  commitSignIn(
    owner: string,
    expected: { revision: number; epoch: number; revocations: number },
    value: Pick<GithubAppAuthorization, "githubUserId" | "login" | "tokens">,
    links: GithubInstallationLink[],
    options?: { clearPendingOrgRequest?: boolean }
  ): Promise<GithubSignInCommit>;
  /** Compare-and-swap rotation. Null when another writer won or the connection is gone. */
  rotateTokens(
    owner: string,
    expected: Pick<GithubAppAuthorization, "connectionId" | "generation">,
    tokens: GithubUserTokens
  ): Promise<GithubAppAuthorization | null>;
  setPendingOrgRequest(owner: string, at: string | null): Promise<void>;
  /** Marks one account disconnected. False when the owner has no such link. */
  unlink(owner: string, installationId: number): Promise<boolean>;
  /** Deletes the connection and every link in one step. Null when nothing was connected. */
  disconnectAll(
    owner: string
  ): Promise<{ kind: "pat" } | ({ kind: "app" } & GithubDiscardedTokens) | null>;
  /** Deletes exactly this sign-in and keeps the links. False when it was already replaced. */
  dropConnection(
    owner: string,
    expected: Pick<GithubAppAuthorization, "connectionId" | "generation">
  ): Promise<boolean>;
  /** Webhook writes, across every owner that linked the installation. */
  setStatusForInstallation(
    installationId: number,
    status: GithubInstallationStatus,
    only: GithubInstallationStatus[]
  ): Promise<void>;
  setRepoCountForInstallation(
    installationId: number,
    repoSelection: "all" | "selected" | null,
    repoCount: number | null
  ): Promise<void>;
  /** Whether this GitHub account's grant is being ended, and how many times that has started. */
  revocation(githubUserId: number): Promise<{ serial: number; running: boolean }>;
  /**
   * True when someone is connected to this GitHub account, so its grant must stay. Otherwise
   * announces a revoke, and `endRevocation` must follow once GitHub has answered.
   */
  claimRevocation(githubUserId: number): Promise<boolean>;
  endRevocation(githubUserId: number): Promise<void>;
  ownersForGithubUser(githubUserId: number): Promise<string[]>;
}
