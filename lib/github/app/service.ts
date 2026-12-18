import type { GithubAppConfig } from "@/lib/github/app/config";
import type {
  GithubAppAuthorization,
  GithubConnectionStore,
  GithubInstallationLink,
  GithubInstallationStatus,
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
  revokeGithubGrant,
  type FetchLike,
  type GithubInstallation,
} from "@/lib/github/app/api";
import { githubInstallationSettingsUrl } from "@/lib/github/app/config";

/**
 * The GitHub App connection (COA-506): link, self-heal, read and disconnect.
 *
 * Self-healing rules:
 * - An installation is linked only when it appears in the user's own `GET /user/installations`.
 * - Reconcile runs on connect, on the background status check and lazily when a read fails, and
 *   fixes drift both ways: new installations are linked, missing ones marked removed.
 * - The user token is refreshed before "Reconnect" is ever shown.
 */

export type GithubAppServiceDeps = {
  config: GithubAppConfig;
  store: GithubConnectionStore;
  fetch: FetchLike;
  now?: () => number;
};

/** Refresh a user token this long before it expires. */
export const GITHUB_REFRESH_LEEWAY_MS = 60_000;
/** Installation tokens live an hour; reuse one for at most this long. */
export const GITHUB_INSTALLATION_TOKEN_TTL_MS = 55 * 60_000;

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

  let tokens;

  try {
    tokens = await refreshGithubUserToken(deps.config, refreshToken, deps.fetch, at);
  } catch (error) {
    // Refresh tokens are single-use: another instance may already have rotated this one.
    if (error instanceof GithubAppError && error.code === "reconnect") {
      const elsewhere = successor(auth, await reloadAuthorization(deps, auth.owner), at);

      if (elsewhere) return elsewhere;
    }
    throw error;
  }

  const saved = await deps.store.rotateTokens(auth.owner, auth, tokens);

  if (saved) return saved;
  // Lost the race, or the user disconnected meanwhile: never write into a later connection.
  const elsewhere = successor(auth, await reloadAuthorization(deps, auth.owner), at);

  if (elsewhere) return elsewhere;
  throw new GithubAppError("reconnect");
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

/**
 * Bring stored links in line with what GitHub says this user can reach. `explicit` (a Connect
 * or Add organization click) also relinks installations the user had disconnected in Organic.
 */
export async function reconcileInstallations(
  deps: GithubAppServiceDeps,
  auth: GithubAppAuthorization,
  installations: GithubInstallation[],
  options: { explicit?: boolean } = {}
): Promise<GithubInstallationLink[]> {
  const existing = await deps.store.listLinks(auth.owner);
  const byId = new Map(existing.map((link) => [link.installationId, link]));
  const seen = new Set<number>();
  const at = new Date(now(deps)).toISOString();
  const counts = await mapLimit(installations, 4, (installation) =>
    installation.suspended
      ? Promise.resolve(null)
      : countGithubInstallationRepos(
          auth.tokens.accessToken,
          installation.installationId,
          deps.fetch
        )
  );
  const next: GithubInstallationLink[] = [];
  let newOrganization = false;

  installations.forEach((installation, index) => {
    seen.add(installation.installationId);
    const previous = byId.get(installation.installationId);
    const keepUnlinked = previous?.status === "unlinked" && !options.explicit;
    const status: GithubInstallationStatus = keepUnlinked
      ? "unlinked"
      : installation.suspended
        ? "suspended"
        : "active";

    if (!previous && installation.accountType === "Organization") newOrganization = true;
    next.push({
      installationId: installation.installationId,
      accountLogin: installation.accountLogin,
      accountType: installation.accountType,
      status,
      repoSelection: installation.repoSelection,
      repoCount: counts[index] ?? previous?.repoCount ?? null,
      linkedAt:
        previous && previous.status !== "removed" && previous.status !== "unlinked"
          ? previous.linkedAt
          : at,
    });
  });

  for (const link of existing) {
    if (seen.has(link.installationId)) continue;
    // Gone from GitHub, or this user lost access to it.
    if (link.status !== "removed" && link.status !== "unlinked") {
      next.push({ ...link, status: "removed" });
    } else {
      next.push(link);
    }
  }

  await deps.store.saveLinks(auth.owner, next);
  // An organization request is settled once a new organization installation shows up.
  if (auth.pendingOrgRequestAt && newOrganization) {
    await deps.store.setPendingOrgRequest(auth.owner, null);
  }

  return next.sort(
    (a, b) => a.linkedAt.localeCompare(b.linkedAt) || a.installationId - b.installationId
  );
}

// --- Connect -----------------------------------------------------------------------------

export type GithubConnectResult = { links: GithubInstallationLink[]; needsInstall: boolean };

/**
 * Finish the App's user OAuth: verify the user, list their installations of this App, save the
 * sealed tokens (replacing any legacy token row) and link everything they can reach.
 */
export async function completeGithubAuthorization(
  deps: GithubAppServiceDeps,
  owner: string,
  input: { code: string; redirectUri: string; verifier: string; explicit?: boolean }
): Promise<GithubConnectResult> {
  const tokens = await exchangeGithubCode(deps.config, input, deps.fetch, now(deps));
  const user = await readGithubUser(tokens.accessToken, deps.fetch);
  const installations = await listGithubUserInstallations(
    deps.config,
    tokens.accessToken,
    deps.fetch
  );
  const previous = await deps.store.load(owner).catch(() => null);

  // A different GitHub account starts from a clean slate.
  if (previous?.kind === "app" && previous.authorization.githubUserId !== user.githubUserId) {
    await deps.store.removeLinks(owner);
  }
  const saved = await deps.store.saveAuthorization(owner, { ...user, tokens });
  const auth =
    previous?.kind === "app" && previous.authorization.pendingOrgRequestAt
      ? { ...saved, pendingOrgRequestAt: previous.authorization.pendingOrgRequestAt }
      : saved;

  if (auth.pendingOrgRequestAt)
    await deps.store.setPendingOrgRequest(owner, auth.pendingOrgRequestAt);
  // Only a Connect, Reconnect or Add organization click relinks accounts the user unlinked; a
  // return from GitHub's repo settings ("Change repos") must not.
  const links = await reconcileInstallations(deps, auth, installations, {
    explicit: input.explicit === true,
  });

  return { links, needsInstall: !links.some((link) => link.status === "active") };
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
  status: Exclude<GithubInstallationStatus, "unlinked">;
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

function publicAccounts(links: GithubInstallationLink[]): GithubAccountStatus[] {
  return links.flatMap((link) =>
    link.status === "unlinked"
      ? []
      : [
          {
            installationId: link.installationId,
            login: link.accountLogin,
            type: link.accountType,
            status: link.status,
            repoSelection: link.repoSelection,
            repoCount: link.repoCount,
            since: link.linkedAt,
            manageUrl: githubInstallationSettingsUrl(link),
          },
        ]
  );
}

/** Fails if a status body could carry a credential. */
export function assertNoGithubSecrets(body: unknown): void {
  const text = JSON.stringify(body);

  if (/gh[opsur]_[A-Za-z0-9]{8,}|github_pat_|-----BEGIN|"(access|refresh)_?token"/i.test(text)) {
    throw new Error("GitHub status contained a credential");
  }
}

/**
 * The background check behind the Settings card. Re-checks the user's installations live and
 * fixes drift; with GitHub unreachable it answers from the stored links as `unavailable`.
 */
export async function githubConnectionStatus(
  deps: GithubAppServiceDeps,
  owner: string
): Promise<GithubPublicStatus> {
  const stored = await deps.store.load(owner);
  const base = { login: null, legacy: false, pendingOrgRequest: false };

  if (!stored) {
    // Tokens revoked on GitHub (webhook) while links remain: the user must sign in again.
    const links = publicAccounts(await deps.store.listLinks(owner));

    return { ...base, state: links.length ? "reconnect" : "disconnected", accounts: links };
  }
  if (stored.kind === "pat") {
    return {
      ...base,
      state: "reconnect",
      login: stored.legacy.record.login,
      legacy: true,
      accounts: [],
    };
  }

  let auth = stored.authorization;
  const summary = (state: GithubPublicStatus["state"], links: GithubInstallationLink[]) => ({
    state,
    login: auth.login,
    legacy: false,
    pendingOrgRequest: Boolean(auth.pendingOrgRequestAt),
    accounts: publicAccounts(links),
  });

  try {
    const listed = await withUserToken(deps, auth, (token) =>
      listGithubUserInstallations(deps.config, token, deps.fetch)
    );

    auth = listed.auth;
    const links = await reconcileInstallations(deps, auth, listed.value);
    const fresh = await reloadAuthorization(deps, owner);

    if (fresh) auth = fresh;

    return summary("connected", links);
  } catch (error) {
    const links = await deps.store.listLinks(owner).catch(() => []);

    if (error instanceof GithubAppError && error.code === "reconnect") {
      return summary("reconnect", links);
    }

    return summary("unavailable", links);
  }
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

  return {
    token: await mintCached(deps, checked.auth, link.installationId, repo),
    login: checked.auth.login,
    installationId: link.installationId,
  };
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
 * - Links left behind by a grant revoked on GitHub throw `reconnect`: a broken connection is not
 *   "no connection", so the caller must not fall back.
 */
export async function resolveGithubRepoAccess(
  deps: GithubAppServiceDeps,
  profileId: string,
  owner: string,
  repo: string
): Promise<GithubRepoAccess | null> {
  const stored = await deps.store.load(profileId);
  const pick = (links: GithubInstallationLink[]) =>
    links.find((link) => link.status === "active" && sameLogin(link.accountLogin, owner));

  if (!stored) {
    if (pick(await deps.store.listLinks(profileId))) throw new GithubAppError("reconnect");

    return null;
  }
  if (stored.kind !== "app") return null;
  let auth = stored.authorization;
  const link = pick(await deps.store.listLinks(profileId));
  let failed: { installationId: number; error: GithubAppError } | null = null;

  if (link) {
    try {
      return await tryRepoAccess(deps, auth, link, owner, repo);
    } catch (error) {
      if (
        !(error instanceof GithubAppError) ||
        !["reconnect", "denied", "not_found"].includes(error.code)
      ) {
        throw error;
      }
      failed = { installationId: link.installationId, error };
    }
  }

  // Lazy reconcile: the installation may be new, removed or moved since the last check.
  const listed = await withUserToken(deps, auth, (token) =>
    listGithubUserInstallations(deps.config, token, deps.fetch)
  );

  auth = listed.auth;
  // No link and nothing on GitHub for this owner: skip the per-installation recount and save.
  if (!link && !listed.value.some((entry) => sameLogin(entry.accountLogin, owner))) return null;
  const next = pick(await reconcileInstallations(deps, auth, listed.value));

  if (!next) return null;
  if (failed && next.installationId === failed.installationId) throw failed.error;

  return tryRepoAccess(deps, auth, next, owner, repo);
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

// --- Disconnect --------------------------------------------------------------------------

export type GithubDisconnectResult =
  | { ok: true; revoked: boolean; legacy?: boolean }
  | { ok: false; code: "not_found" };

/**
 * One installation: unlink it in Organic only (it stays on GitHub; Connect relinks it).
 * Everything: delete the sealed tokens and links first, so no read can use them, then revoke
 * the user's grant on GitHub. Installations are never uninstalled.
 */
export async function disconnectGithub(
  deps: GithubAppServiceDeps,
  owner: string,
  installationId?: number
): Promise<GithubDisconnectResult> {
  if (installationId !== undefined) {
    const links = await deps.store.listLinks(owner);
    const link = links.find((entry) => entry.installationId === installationId);

    if (!link) return { ok: false, code: "not_found" };
    await deps.store.saveLinks(owner, [{ ...link, status: "unlinked" }]);

    return { ok: true, revoked: false };
  }

  const stored = await deps.store.load(owner).catch(() => null);
  let token: string | null = null;

  if (stored?.kind === "app") {
    try {
      token = (await activeAuthorization(deps, stored.authorization)).tokens.accessToken;
    } catch {
      token = stored.authorization.tokens.accessToken;
    }
  }

  await deps.store.removeLinks(owner);
  await deps.store.removeConnection(owner);

  if (stored?.kind === "pat") return { ok: true, revoked: false, legacy: true };
  if (!token) return { ok: true, revoked: false };

  try {
    await revokeGithubGrant(deps.config, token, deps.fetch);

    return { ok: true, revoked: true };
  } catch {
    return { ok: true, revoked: false };
  }
}
