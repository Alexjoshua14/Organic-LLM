import type { GithubAppConfig } from "@/lib/github/app/config";
import type {
  GithubAppAuthorization,
  GithubConnectionStore,
  GithubDiscardedTokens,
  GithubGuard,
  GithubInstallationLink,
  GithubInstallationStatus,
  GithubStoredConnection,
} from "@/lib/github/app/types";

import { createHmac, randomBytes } from "node:crypto";

import {
  assertGithubUserCanRead,
  countGithubInstallationRepos,
  exchangeGithubCode,
  GithubAppError,
  listGithubUserInstallations,
  mintGithubInstallationToken,
  readGithubUser,
  refreshGithubUserToken,
  revokeGithubAccess,
  type FetchLike,
  type GithubInstallation,
  type GithubUserTokens,
} from "@/lib/github/app/api";
import { githubInstallationSettingsUrl } from "@/lib/github/app/config";

/**
 * The GitHub App connection (COA-506): link, self-heal, read and disconnect.
 *
 * - An installation is linked only when it appears in the user's own `GET /user/installations`.
 * - Reconcile runs on connect, on the background status check and lazily when a read fails, and
 *   fixes drift both ways: new installations are linked, missing ones marked removed.
 * - Asking GitHub takes time, and the user may disconnect or switch accounts meanwhile. So every
 *   flow reads the owner's guard first and its save is refused if anything changed since.
 * - An account the user disconnected stays disconnected until they reconnect that account.
 * - The user token is refreshed before "Reconnect" is ever shown.
 */

export type GithubAppServiceDeps = {
  config: GithubAppConfig;
  store: GithubConnectionStore;
  fetch: FetchLike;
  now?: () => number;
  /** Test seam for the short waits below. */
  sleep?: (ms: number) => Promise<void>;
};

/** Refresh a user token this long before it expires. */
export const GITHUB_REFRESH_LEEWAY_MS = 60_000;
/** Installation tokens live an hour; reuse one for at most this long. */
export const GITHUB_INSTALLATION_TOKEN_TTL_MS = 55 * 60_000;

/** Waits between tries to save refreshed tokens. GitHub has already retired the old ones. */
export const GITHUB_SAVE_RETRY_MS = [150, 500];
/** How often, and how long, to look for tokens another server refreshed but hasn't saved yet. */
export const GITHUB_SUCCESSOR_WAIT_MS = [250, 500, 750];
/** Tries for something the user clicked; a background check settles for fewer. */
const CLICK_ATTEMPTS = 5;
const CHECK_ATTEMPTS = 2;
/** Up to 15 seconds for GitHub to answer a revoke of the same account's grant. */
const GITHUB_REVOCATION_LOOKS = 61;
const GITHUB_REVOCATION_WAIT_MS = 250;

const pause = (deps: GithubAppServiceDeps, ms: number) =>
  (deps.sleep ?? ((wait) => new Promise<void>((resolve) => setTimeout(resolve, wait))))(ms);
const now = (deps: GithubAppServiceDeps) => (deps.now ?? Date.now)();
const sameLogin = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

async function mapLimit<T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;

        out[index] = await fn(items[index]);
      }
    })
  );

  return out;
}

// --- User token: refresh with single-flight and a compare-and-swap on `generation` ---------

const refreshes = new Map<string, Promise<GithubAppAuthorization>>();

async function reloadAuthorization(
  deps: GithubAppServiceDeps,
  owner: string
): Promise<GithubAppAuthorization | null> {
  const stored = await deps.store.load(owner);

  return stored?.kind === "app" ? stored.authorization : null;
}

/** A successor written by another request or instance for this same connection, if usable. */
function successor(
  current: GithubAppAuthorization,
  reloaded: GithubAppAuthorization | null,
  at: number
): GithubAppAuthorization | null {
  if (!reloaded || reloaded.connectionId !== current.connectionId) return null;
  if (reloaded.generation <= current.generation) return null;
  const expires = reloaded.tokens.expiresAt;

  return expires === null || expires > at + GITHUB_REFRESH_LEEWAY_MS ? reloaded : null;
}

/**
 * Refresh tokens are single-use, so a refusal may only mean another server got there first and is
 * still saving. Look again briefly before calling the sign-in dead.
 */
async function awaitSuccessor(
  deps: GithubAppServiceDeps,
  auth: GithubAppAuthorization,
  at: number
): Promise<GithubAppAuthorization | null> {
  for (const wait of [0, ...GITHUB_SUCCESSOR_WAIT_MS]) {
    if (wait) await pause(deps, wait);
    const reloaded = await reloadAuthorization(deps, auth.owner);
    const found = successor(auth, reloaded, at);

    if (found) return found;
    // Disconnected, or replaced by a new sign-in: no successor is coming.
    if (reloaded?.connectionId !== auth.connectionId) return null;
  }

  return null;
}

/** A storage failure here would lose the only working tokens, so the save is retried. */
async function saveRotation(
  deps: GithubAppServiceDeps,
  auth: GithubAppAuthorization,
  tokens: GithubUserTokens
): Promise<GithubAppAuthorization | null> {
  for (const wait of GITHUB_SAVE_RETRY_MS) {
    try {
      return await deps.store.rotateTokens(auth.owner, auth, tokens);
    } catch {
      await pause(deps, wait);
    }
  }

  return deps.store.rotateTokens(auth.owner, auth, tokens);
}

async function rotate(
  deps: GithubAppServiceDeps,
  auth: GithubAppAuthorization
): Promise<GithubAppAuthorization> {
  const refreshToken = auth.tokens.refreshToken;
  const at = now(deps);

  if (
    !refreshToken ||
    (auth.tokens.refreshExpiresAt !== null && auth.tokens.refreshExpiresAt <= at)
  ) {
    const elsewhere = successor(auth, await reloadAuthorization(deps, auth.owner), at);

    if (elsewhere) return elsewhere;
    throw new GithubAppError("reconnect");
  }

  let tokens: GithubUserTokens;

  try {
    tokens = await refreshGithubUserToken(deps.config, refreshToken, deps.fetch, at);
  } catch (error) {
    if (error instanceof GithubAppError && error.code === "reconnect") {
      const elsewhere = await awaitSuccessor(deps, auth, at);

      if (elsewhere) return elsewhere;
    }
    throw error;
  }

  const saved = await saveRotation(deps, auth, tokens);

  if (saved) return saved;
  // An earlier try may have been saved even though its answer was lost.
  const elsewhere = successor(auth, await reloadAuthorization(deps, auth.owner), at);

  if (elsewhere) return elsewhere;
  // The user disconnected or signed in again meanwhile. These tokens belong to nobody now, and
  // the disconnect could only revoke the ones they replaced.
  await releaseGithubTokens(deps, {
    githubUserId: auth.githubUserId,
    tokens,
    // Unknown counts as shared: ending the whole grant could cut off someone else.
    shared: await deps.store.claimRevocation(auth.githubUserId).catch(() => true),
  });
  throw new GithubAppError("reconnect");
}

/**
 * Revoke tokens Organic no longer stores. When another Organic user is connected to the same
 * GitHub account only this sign-in is ended, because GitHub's grant covers all of them.
 * True only when GitHub confirmed it.
 */
async function releaseGithubTokens(
  deps: GithubAppServiceDeps,
  discarded: GithubDiscardedTokens
): Promise<boolean> {
  const { tokens, shared } = discarded;
  const scope = shared ? "token" : "grant";
  const at = now(deps);

  try {
    if (!tokens) return false;
    if (
      (tokens.expiresAt === null || tokens.expiresAt > at) &&
      (await revokeGithubAccess(deps.config, scope, tokens.accessToken, deps.fetch))
    ) {
      return true;
    }
    // GitHub only accepts a live token here, so an expired one is refreshed to be revoked.
    if (!tokens.refreshToken) return false;
    const fresh = await refreshGithubUserToken(deps.config, tokens.refreshToken, deps.fetch, at);

    return await revokeGithubAccess(deps.config, scope, fresh.accessToken, deps.fetch);
  } catch {
    return false;
  } finally {
    // Sign-ins for this GitHub account wait for this. If it can't be saved, it lapses by itself.
    if (!shared) await deps.store.endRevocation(discarded.githubUserId).catch(() => undefined);
  }
}

/**
 * The account's revocation serial once no revoke is running. A sign-in finished during one would
 * be saved as connected and then die with the grant.
 */
async function settledRevocations(
  deps: GithubAppServiceDeps,
  githubUserId: number
): Promise<number> {
  for (let look = 0; look < GITHUB_REVOCATION_LOOKS; look++) {
    if (look) await pause(deps, GITHUB_REVOCATION_WAIT_MS);
    const { serial, running } = await deps.store.revocation(githubUserId);

    if (!running) return serial;
  }
  throw new GithubAppError("unavailable");
}

/** The authorization with a usable access token, refreshing when it is near expiry or `force`d. */
export async function activeAuthorization(
  deps: GithubAppServiceDeps,
  auth: GithubAppAuthorization,
  force = false
): Promise<GithubAppAuthorization> {
  const expires = auth.tokens.expiresAt;

  if (!force && (expires === null || expires > now(deps) + GITHUB_REFRESH_LEEWAY_MS)) return auth;
  const key = `${auth.owner}:${auth.connectionId}:${auth.generation}`;
  const pending = refreshes.get(key);

  if (pending) return pending;
  const promise = rotate(deps, auth).finally(() => refreshes.delete(key));

  refreshes.set(key, promise);

  return promise;
}

/** Run a user-token call; on a 401 refresh once and retry. */
async function withUserToken<T>(
  deps: GithubAppServiceDeps,
  auth: GithubAppAuthorization,
  run: (token: string, auth: GithubAppAuthorization) => Promise<T>
): Promise<{ value: T; auth: GithubAppAuthorization }> {
  let current = await activeAuthorization(deps, auth);

  try {
    return { value: await run(current.tokens.accessToken, current), auth: current };
  } catch (error) {
    if (!(error instanceof GithubAppError) || error.code !== "reconnect") throw error;
    current = await activeAuthorization(deps, current, true);

    return { value: await run(current.tokens.accessToken, current), auth: current };
  }
}

// --- Reconcile ---------------------------------------------------------------------------

type Snapshot = {
  guard: GithubGuard;
  connection: GithubStoredConnection | null;
  links: GithubInstallationLink[];
};

/** The guard is read first: anything that changes after it makes a later save fail. */
async function snapshot(deps: GithubAppServiceDeps, owner: string): Promise<Snapshot> {
  const guard = await deps.store.guard(owner);
  const [connection, links] = await Promise.all([
    deps.store.load(owner),
    deps.store.listLinks(owner),
  ]);

  return { guard, connection, links };
}

type CountedInstallation = GithubInstallation & { repoCount: number | null };

/** Counts are for display, so one that fails or times out is unknown, not a failed check. */
function countRepos(
  deps: GithubAppServiceDeps,
  token: string,
  installations: GithubInstallation[]
): Promise<CountedInstallation[]> {
  const unique = [...new Map(installations.map((entry) => [entry.installationId, entry])).values()];

  return mapLimit(unique, 4, async (installation) => ({
    ...installation,
    repoCount: installation.suspended
      ? null
      : await countGithubInstallationRepos(token, installation.installationId, deps.fetch).catch(
          () => null
        ),
  }));
}

/** A link from before a reinstall, which gives the same account a new installation id. */
function isSameAccount(link: GithubInstallationLink, installation: GithubInstallation): boolean {
  if (link.accountId !== null && installation.accountId !== null) {
    return link.accountId === installation.accountId;
  }

  // Rows from before account ids were stored. A login can change hands, so it may only keep
  // something disconnected, never link it.
  return link.status === "unlinked" && sameLogin(link.accountLogin, installation.accountLogin);
}

/**
 * What the links should be, given what GitHub lists for this user. Pure. `relink` is the one
 * installation the user asked to reconnect; every other disconnected account stays so.
 */
export function mergeInstallationLinks(
  existing: GithubInstallationLink[],
  installations: CountedInstallation[],
  options: { at: string; relink?: number }
): { links: GithubInstallationLink[]; newOrganization: boolean } {
  const byId = new Map(existing.map((link) => [link.installationId, link]));
  const listed = new Set(installations.map((installation) => installation.installationId));
  const reinstalled = new Set<number>();
  let newOrganization = false;

  const links = installations.map((installation): GithubInstallationLink => {
    const id = installation.installationId;
    const same = byId.get(id);
    const previous =
      same ??
      existing.find((link) => !listed.has(link.installationId) && isSameAccount(link, installation));

    if (!same) {
      if (previous) reinstalled.add(previous.installationId);
      if (installation.accountType === "Organization") newOrganization = true;
    }
    const status: GithubInstallationStatus =
      previous?.status === "unlinked" && options.relink !== id
        ? "unlinked"
        : installation.suspended
          ? "suspended"
          : "active";
    const continues =
      previous !== undefined &&
      previous.status !== "removed" &&
      (previous.status === "unlinked") === (status === "unlinked");

    return {
      installationId: id,
      accountId: installation.accountId ?? previous?.accountId ?? null,
      accountLogin: installation.accountLogin,
      accountType: installation.accountType,
      status,
      repoSelection: installation.repoSelection,
      repoCount: installation.repoCount ?? previous?.repoCount ?? null,
      linkedAt: continues ? previous.linkedAt : options.at,
    };
  });

  for (const link of existing) {
    if (listed.has(link.installationId) || reinstalled.has(link.installationId)) continue;
    // Gone from GitHub, or this user can no longer see it.
    links.push(link.status === "unlinked" ? link : { ...link, status: "removed" });
  }

  return { links, newOrganization };
}

function sameLinks(a: GithubInstallationLink[], b: GithubInstallationLink[]): boolean {
  const key = (links: GithubInstallationLink[]) =>
    links
      .map((link) =>
        JSON.stringify([
          link.installationId,
          link.accountId,
          link.accountLogin,
          link.accountType,
          link.status,
          link.repoSelection,
          link.repoCount,
          link.linkedAt,
        ])
      )
      .sort()
      .join();

  return key(a) === key(b);
}

function sortLinks(links: GithubInstallationLink[]): GithubInstallationLink[] {
  return [...links].sort(
    (a, b) => a.linkedAt.localeCompare(b.linkedAt) || a.installationId - b.installationId
  );
}

/** Save what GitHub listed. Null when something changed since `from` was read: nothing is saved. */
async function saveReconciled(
  deps: GithubAppServiceDeps,
  owner: string,
  from: Snapshot,
  auth: GithubAppAuthorization,
  installations: GithubInstallation[],
  relink?: number
): Promise<GithubInstallationLink[] | null> {
  const counted = await countRepos(deps, auth.tokens.accessToken, installations);
  const { links, newOrganization } = mergeInstallationLinks(from.links, counted, {
    at: new Date(now(deps)).toISOString(),
    relink,
  });
  // An organization request is settled once a new organization installation shows up.
  const clearPendingOrgRequest = Boolean(auth.pendingOrgRequestAt) && newOrganization;

  if (!clearPendingOrgRequest && sameLinks(from.links, links)) {
    // Nothing to write, but the answer must still be about the current state.
    const current = await deps.store.guard(owner);

    return current.revision === from.guard.revision ? sortLinks(links) : null;
  }
  const saved = await deps.store.commitLinks(
    owner,
    { revision: from.guard.revision, connectionId: auth.connectionId },
    links,
    { clearPendingOrgRequest }
  );

  return saved ? sortLinks(links) : null;
}

type Reconciled =
  | { ok: true; links: GithubInstallationLink[]; listed: Set<number> }
  /**
   * `gone`: no App connection. `not_installed`: GitHub no longer lists the one to relink.
   * `superseded`: the user disconnected an account after asking to relink one.
   */
  | { ok: false; code: "gone" | "not_installed" | "superseded" | "conflict" };

/** Ask GitHub what this user can reach and store it, starting over if something changed. */
async function reconcile(
  deps: GithubAppServiceDeps,
  owner: string,
  options: { attempts: number; relink?: number }
): Promise<Reconciled> {
  let clicked: number | null = null;

  for (let attempt = 1; attempt <= options.attempts; attempt++) {
    const from = await snapshot(deps, owner);

    clicked ??= from.guard.unlinks;
    // Trying again must not turn an older Reconnect into the last word.
    if (options.relink !== undefined && from.guard.unlinks !== clicked) {
      return { ok: false, code: "superseded" };
    }

    if (from.connection?.kind !== "app") return { ok: false, code: "gone" };
    const tried = from.connection.authorization;
    let listed;

    try {
      listed = await withUserToken(deps, tried, (token) =>
        listGithubUserInstallations(deps.config, token, deps.fetch)
      );
    } catch (error) {
      // A sign-in that finished meanwhile replaced this one, so its failure says nothing now.
      const current = await reloadAuthorization(deps, owner);

      if (current?.connectionId === tried.connectionId || attempt === options.attempts) throw error;
      continue;
    }

    const ids = new Set(listed.value.map((entry) => entry.installationId));

    if (options.relink !== undefined && !ids.has(options.relink)) {
      return { ok: false, code: "not_installed" };
    }
    const links = await saveReconciled(
      deps,
      owner,
      from,
      listed.auth,
      listed.value,
      options.relink
    );

    if (links) return { ok: true, links, listed: ids };
  }

  return { ok: false, code: "conflict" };
}

/** The background reconcile a webhook asks for. Links nothing the user disconnected. */
export async function refreshGithubLinks(
  deps: GithubAppServiceDeps,
  owner: string
): Promise<void> {
  await reconcile(deps, owner, { attempts: CHECK_ATTEMPTS });
}

export type GithubRelinkResult = { ok: true } | { ok: false; code: "not_installed" | "superseded" | "unavailable" };

/** Reconnect one account the user had disconnected, if GitHub still lists it for them. */
export async function relinkGithubInstallation(
  deps: GithubAppServiceDeps,
  owner: string,
  installationId: number
): Promise<GithubRelinkResult> {
  const result = await reconcile(deps, owner, {
    attempts: CLICK_ATTEMPTS,
    relink: installationId,
  });

  if (result.ok) return { ok: true };

  return {
    ok: false,
    code:
      result.code === "not_installed" || result.code === "superseded" ? result.code : "unavailable",
  };
}

// --- Connect -----------------------------------------------------------------------------

export type GithubConnectResult = { links: GithubInstallationLink[]; needsInstall: boolean };

/**
 * Finish the App's user OAuth: verify the user, list their installations of this App, and save
 * the sealed tokens and links together. `epoch` is from when the user clicked: if they chose
 * Disconnect all since, the sign-in is thrown away. `relink` is the installation they just made
 * from Organic, which counts only if GitHub lists it for them and they have disconnected nothing
 * since `unlinks`.
 */
export async function completeGithubAuthorization(
  deps: GithubAppServiceDeps,
  owner: string,
  input: {
    code: string;
    redirectUri: string;
    verifier: string;
    epoch: number;
    relink?: { installationId: number; unlinks: number };
  }
): Promise<GithubConnectResult> {
  const tokens = await exchangeGithubCode(deps.config, input, deps.fetch, now(deps));
  let saved: GithubConnectResult | null = null;
  let replaced: GithubDiscardedTokens | null = null;
  let mayBeSaved = false;
  /** What to end on GitHub if this sign-in isn't kept: by default only itself. */
  let unused: GithubDiscardedTokens = { githubUserId: 0, tokens, shared: true };

  try {
    const user = await readGithubUser(tokens.accessToken, deps.fetch);

    for (let attempt = 0; attempt < CLICK_ATTEMPTS && !saved; attempt++) {
      // The guard comes before GitHub's list, so a change during the listing starts it over. The
      // code is spent, but its tokens are good for another try.
      const guard = await deps.store.guard(owner);
      // Also before the list, which GitHub answers only if no revoke has ended these tokens.
      const revocations = await settledRevocations(deps, user.githubUserId);
      const installations = await listGithubUserInstallations(
        deps.config,
        tokens.accessToken,
        deps.fetch
      );
      const counted = await countRepos(deps, tokens.accessToken, installations);
      // A different GitHub account starts from a clean slate.
      const switched = guard.githubUserId !== null && guard.githubUserId !== user.githubUserId;
      const { links, newOrganization } = mergeInstallationLinks(
        switched ? [] : await deps.store.listLinks(owner),
        counted,
        {
          at: new Date(now(deps)).toISOString(),
          relink:
            input.relink?.unlinks === guard.unlinks ? input.relink.installationId : undefined,
        }
      );

      mayBeSaved = true;
      const commit = await deps.store.commitSignIn(
        owner,
        { revision: guard.revision, epoch: input.epoch, revocations },
        { ...user, tokens },
        links,
        { clearPendingOrgRequest: newOrganization }
      );

      if (commit.result === "ok") {
        saved = { links: sortLinks(links), needsInstall: installations.length === 0 };
        replaced = commit.replaced;
        break;
      }
      mayBeSaved = false;
      if (commit.result === "superseded") {
        unused = { githubUserId: user.githubUserId, tokens, shared: commit.shared };
        throw new GithubAppError("disconnected");
      }
    }
    if (!saved) throw new GithubAppError("unavailable");
  } catch (error) {
    // A storage error can hide a save that worked; revoking then would break a good connection.
    if (!mayBeSaved) await releaseGithubTokens(deps, unused);
    throw error;
  }
  // The sign-in this one replaced, whether for another GitHub account or the same one.
  if (replaced) await releaseGithubTokens(deps, replaced);

  return saved;
}

export async function markGithubOrgRequest(deps: GithubAppServiceDeps, owner: string) {
  const stored = await deps.store.load(owner);

  if (stored?.kind === "app") {
    await deps.store.setPendingOrgRequest(owner, new Date(now(deps)).toISOString());
  }
}

// --- Status ------------------------------------------------------------------------------

export type GithubAccountStatus = {
  installationId: number;
  login: string;
  type: "User" | "Organization";
  /** `unlinked`: disconnected in Organic, still installed on GitHub. */
  status: GithubInstallationStatus;
  repoSelection: "all" | "selected" | null;
  repoCount: number | null;
  since: string;
  manageUrl: string;
};

/** Everything the Settings card shows. Allowlisted fields only: no token ever appears here. */
export type GithubPublicStatus = {
  state: "unconfigured" | "disconnected" | "connected" | "reconnect" | "unavailable";
  login: string | null;
  /** A token connection from before the App. */
  legacy: boolean;
  pendingOrgRequest: boolean;
  accounts: GithubAccountStatus[];
};

/**
 * `listed` is what GitHub shows this user right now. A disconnected account appears only while it
 * is there to reconnect; without an answer from GitHub it stays hidden.
 */
function publicAccounts(
  links: GithubInstallationLink[],
  listed?: Set<number>
): GithubAccountStatus[] {
  return links
    .filter((link) => link.status !== "unlinked" || listed?.has(link.installationId))
    .map((link) => ({
      installationId: link.installationId,
      login: link.accountLogin,
      type: link.accountType,
      status: link.status,
      repoSelection: link.repoSelection,
      repoCount: link.repoCount,
      since: link.linkedAt,
      manageUrl: githubInstallationSettingsUrl(link),
    }));
}

/** Fails if a status body could carry a credential. */
export function assertNoGithubSecrets(body: unknown): void {
  const text = JSON.stringify(body);

  if (/gh[opsur]_[A-Za-z0-9]{8,}|github_pat_|-----BEGIN|"(access|refresh)_?token"/i.test(text)) {
    throw new Error("GitHub status contained a credential");
  }
}

/** The status as stored, without asking GitHub. `state` applies to a live App connection. */
function storedStatus(
  from: Pick<Snapshot, "connection" | "links">,
  state: GithubPublicStatus["state"],
  listed?: Set<number>
): GithubPublicStatus {
  const { connection } = from;

  if (connection?.kind === "pat") {
    return {
      state: "reconnect",
      login: connection.legacy.record.login,
      legacy: true,
      pendingOrgRequest: false,
      accounts: [],
    };
  }
  const accounts = publicAccounts(from.links, listed);

  if (!connection) {
    // The grant was revoked on GitHub while links remain: the user must sign in again.
    return {
      state: accounts.length ? "reconnect" : "disconnected",
      login: null,
      legacy: false,
      pendingOrgRequest: false,
      accounts,
    };
  }

  return {
    state,
    login: connection.authorization.login,
    legacy: false,
    pendingOrgRequest: Boolean(connection.authorization.pendingOrgRequestAt),
    accounts,
  };
}

/**
 * The background check behind the Settings card. Re-checks the user's installations live and
 * fixes drift; with GitHub unreachable it answers from the stored links as `unavailable`. The
 * answer is always derived from what is stored when it returns, so a disconnect made while it ran
 * is what the user sees.
 */
export async function githubConnectionStatus(
  deps: GithubAppServiceDeps,
  owner: string
): Promise<GithubPublicStatus> {
  let state: GithubPublicStatus["state"] = "connected";
  let listed: Set<number> | undefined;

  try {
    const result = await reconcile(deps, owner, { attempts: CHECK_ATTEMPTS });

    if (result.ok) listed = result.listed;
  } catch (error) {
    // Anything but GitHub's own answer is a storage failure, and the read below reports it.
    state =
      error instanceof GithubAppError && error.code === "reconnect" ? "reconnect" : "unavailable";
  }
  const [connection, links] = await Promise.all([
    deps.store.load(owner),
    deps.store.listLinks(owner),
  ]);

  return storedStatus({ connection, links: sortLinks(links) }, state, listed);
}

/**
 * With no App configured nothing can be checked or revoked, but a connection saved earlier can
 * still be shown and deleted. A storage failure is thrown, never shown as "nothing here".
 */
export async function unconfiguredGithubStatus(
  store: GithubConnectionStore,
  owner: string
): Promise<GithubPublicStatus> {
  const connection = await store.load(owner);
  const links = connection ? [] : await store.listLinks(owner);

  return { ...storedStatus({ connection, links }, "unconfigured"), state: "unconfigured" };
}

// --- Reads -------------------------------------------------------------------------------

const installationTokens = new Map<string, { token: string; expires: number }>();
const cacheKeySecret = new Uint8Array(randomBytes(32));

function cacheKey(
  deps: GithubAppServiceDeps,
  auth: GithubAppAuthorization,
  id: number,
  repo: string
) {
  return createHmac("sha256", cacheKeySecret)
    .update(`${deps.config.appId}:${auth.connectionId}:${id}:${repo.toLowerCase()}`)
    .digest("hex");
}

/** Test seam. */
export function clearGithubInstallationTokenCache() {
  installationTokens.clear();
}

async function mintCached(
  deps: GithubAppServiceDeps,
  auth: GithubAppAuthorization,
  installationId: number,
  repo: string
): Promise<string> {
  const at = now(deps);

  for (const [key, entry] of installationTokens)
    if (entry.expires <= at) installationTokens.delete(key);
  const key = cacheKey(deps, auth, installationId, repo);
  const cached = installationTokens.get(key);

  if (cached) return cached.token;
  const minted = await mintGithubInstallationToken(
    deps.config,
    installationId,
    repo,
    deps.fetch,
    at
  );

  if (installationTokens.size >= 256)
    installationTokens.delete(installationTokens.keys().next().value!);
  installationTokens.set(key, {
    token: minted.token,
    expires: Math.min(at + GITHUB_INSTALLATION_TOKEN_TTL_MS, minted.expiresAt - 60_000),
  });

  return minted.token;
}

export type GithubRepoAccess = {
  token: string;
  login: string;
  installationId: number;
};

/** Minting takes a moment. If the user disconnected during it, the read must not go ahead. */
async function assertStillLinked(
  deps: GithubAppServiceDeps,
  auth: GithubAppAuthorization,
  installationId: number
): Promise<void> {
  const [current, links] = await Promise.all([
    reloadAuthorization(deps, auth.owner),
    deps.store.listLinks(auth.owner),
  ]);

  if (
    current?.connectionId !== auth.connectionId ||
    !links.some((link) => link.installationId === installationId && link.status === "active")
  ) {
    throw new GithubAppError("disconnected");
  }
}

async function tryRepoAccess(
  deps: GithubAppServiceDeps,
  auth: GithubAppAuthorization,
  link: GithubInstallationLink,
  owner: string,
  repo: string
): Promise<GithubRepoAccess> {
  const checked = await withUserToken(deps, auth, (token) =>
    assertGithubUserCanRead(token, owner, repo, deps.fetch)
  );
  const token = await mintCached(deps, checked.auth, link.installationId, repo);

  // Never null here: "no connection" would let an admin's read fall back to another token.
  await assertStillLinked(deps, checked.auth, link.installationId);

  return { token, login: checked.auth.login, installationId: link.installationId };
}

/**
 * A read-only token for one repository, minted from the installation that owns it, or null
 * when the user has no App installation on that owner (the caller may fall back).
 *
 * - A repository not selected for a working installation throws `not_selected` at once: the
 *   installation is fine, so there is nothing to reconcile.
 * - On a 401, 403 or 404 it reconciles once, so GitHub-side drift heals mid-read. It retries only
 *   when the owner now resolves to a different installation; the same one would fail the same way.
 * - An owner with no link still costs one installation list, so a newly approved organization
 *   is found, but it is only recounted and saved when that list actually contains the owner.
 * - An account the user disconnected answers null at once; GitHub is not asked.
 * - An owner whose installation is suspended throws `suspended`.
 * - A disconnect while the read was in flight throws `disconnected`.
 * - Signing in again ends the old tokens, so a read using them starts over once on the new ones.
 * - Links left behind by a grant revoked on GitHub throw `reconnect`: a broken connection is not
 *   "no connection", so the caller must not fall back.
 */
export async function resolveGithubRepoAccess(
  deps: GithubAppServiceDeps,
  profileId: string,
  owner: string,
  repo: string
): Promise<GithubRepoAccess | null> {
  const from = await snapshot(deps, profileId);

  try {
    return await repoAccess(deps, profileId, from, owner, repo);
  } catch (error) {
    if (
      !(error instanceof GithubAppError) ||
      !["reconnect", "disconnected"].includes(error.code)
    ) {
      throw error;
    }
    const current = await snapshot(deps, profileId);

    if (
      from.connection?.kind !== "app" ||
      current.connection?.kind !== "app" ||
      current.connection.authorization.connectionId === from.connection.authorization.connectionId
    ) {
      throw error;
    }

    const again = await repoAccess(deps, profileId, current, owner, repo);

    // Disconnected meanwhile. This read began connected, so it must not fall back.
    if (!again) throw error;

    return again;
  }
}

async function repoAccess(
  deps: GithubAppServiceDeps,
  profileId: string,
  from: Snapshot,
  owner: string,
  repo: string
): Promise<GithubRepoAccess | null> {
  const stored = from.connection;
  const pick = (links: GithubInstallationLink[], status: GithubInstallationStatus = "active") =>
    links.find((link) => link.status === status && sameLogin(link.accountLogin, owner));

  if (!stored) {
    if (pick(from.links) || pick(from.links, "suspended")) throw new GithubAppError("reconnect");

    return null;
  }
  if (stored.kind !== "app") return null;
  const link = pick(from.links);
  let failed: { installationId: number; error: GithubAppError } | null = null;

  if (link) {
    try {
      return await tryRepoAccess(deps, stored.authorization, link, owner, repo);
    } catch (error) {
      if (
        !(error instanceof GithubAppError) ||
        !["reconnect", "denied", "not_found"].includes(error.code)
      ) {
        throw error;
      }
      failed = { installationId: link.installationId, error };
    }
  } else if (pick(from.links, "unlinked")) {
    return null;
  }

  // Lazy reconcile: the installation may be new, removed or moved since the last check.
  const listed = await withUserToken(deps, stored.authorization, (token) =>
    listGithubUserInstallations(deps.config, token, deps.fetch)
  );

  // No link and nothing on GitHub for this owner: skip the per-installation recount and save.
  if (!link && !listed.value.some((entry) => sameLogin(entry.accountLogin, owner))) return null;
  const saved = await saveReconciled(deps, profileId, from, listed.auth, listed.value);
  // Something changed meanwhile, such as a disconnect: that wins over this read's older view.
  const links = saved ?? (await deps.store.listLinks(profileId));
  const next = pick(links);

  if (!next) {
    // The link this read started from was disconnected under it.
    if (link && !saved) throw new GithubAppError("disconnected");
    if (pick(links, "suspended")) throw new GithubAppError("suspended");

    return null;
  }
  if (failed && next.installationId === failed.installationId) throw failed.error;

  return tryRepoAccess(deps, listed.auth, next, owner, repo);
}

/** The read-time view of a connection, for the main-chat gate. Database only, no GitHub call. */
export async function githubAppAccounts(
  store: GithubConnectionStore,
  profileId: string
): Promise<{ login: string; accounts: string[] } | null> {
  const stored = await store.load(profileId);

  if (stored?.kind !== "app") return null;
  const accounts = (await store.listLinks(profileId))
    .filter((link) => link.status === "active")
    .map((link) => link.accountLogin);

  return accounts.length ? { login: stored.authorization.login, accounts } : null;
}

// --- GitHub's own notices ------------------------------------------------------------------

/**
 * GitHub says this user revoked the App. A notice can arrive late, after they connected again, so
 * ask GitHub about the stored sign-in and delete exactly that one, only if GitHub refuses it.
 * With no clear answer it is kept: reads fail and Settings asks to reconnect anyway.
 */
export async function confirmGithubRevocation(
  deps: GithubAppServiceDeps,
  owner: string
): Promise<"dropped" | "kept"> {
  const auth = await reloadAuthorization(deps, owner);

  if (!auth) return "kept";

  try {
    // An expired access token is refreshed first, so age alone never looks like a revoke.
    await withUserToken(deps, auth, (token) => readGithubUser(token, deps.fetch));

    return "kept";
  } catch (error) {
    if (!(error instanceof GithubAppError) || error.code !== "reconnect") throw error;

    return (await deps.store.dropConnection(owner, auth)) ? "dropped" : "kept";
  }
}

// --- Disconnect --------------------------------------------------------------------------

/**
 * What happened to Organic's sign-in on GitHub.
 * - revoked: GitHub confirmed it is gone.
 * - shared: only this user's sign-in was ended; another Organic user has the same GitHub account.
 * - unconfirmed: everything is deleted here, but GitHub didn't confirm.
 * - legacy: a pasted token, which only the user can revoke.
 * - none: there was nothing to revoke.
 */
export type GithubRevocation = "revoked" | "shared" | "unconfirmed" | "legacy" | "none";

export type GithubDisconnectResult =
  | { ok: true; revocation: GithubRevocation }
  | { ok: false; code: "not_found" };

/**
 * One installation: unlink it in Organic only (it stays on GitHub, and disconnected here until the
 * user reconnects it). Everything: delete the sealed tokens and links in one step, so no read can
 * use them and nothing in flight can put them back, then revoke on GitHub. Installations are never
 * uninstalled.
 */
export async function disconnectGithub(
  deps: GithubAppServiceDeps,
  owner: string,
  installationId?: number
): Promise<GithubDisconnectResult> {
  if (installationId !== undefined) {
    return (await deps.store.unlink(owner, installationId))
      ? { ok: true, revocation: "none" }
      : { ok: false, code: "not_found" };
  }
  const removed = await deps.store.disconnectAll(owner);

  if (!removed) return { ok: true, revocation: "none" };
  if (removed.kind === "pat") return { ok: true, revocation: "legacy" };
  const confirmed = await releaseGithubTokens(deps, removed);

  return { ok: true, revocation: !confirmed ? "unconfirmed" : removed.shared ? "shared" : "revoked" };
}
