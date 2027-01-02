import type { GithubAppConfig } from "@/lib/github/app/config";

import { GITHUB_APP_PERMISSIONS } from "@/lib/github/app/config";
import { createGithubAppJwt } from "@/lib/github/app/jwt";

/**
 * GitHub calls for the App connection. Every call takes an injected fetch so tests run against a
 * fake GitHub. Response bodies are never logged or echoed: errors carry a status and a code only.
 */

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type GithubUserTokens = {
  accessToken: string;
  refreshToken: string | null;
  /** Epoch ms; null when GitHub issued a non-expiring token. */
  expiresAt: number | null;
  refreshExpiresAt: number | null;
};

export type GithubInstallation = {
  installationId: number;
  /** The account's numeric id. Logins can be renamed and reused; this can't. */
  accountId: number | null;
  accountLogin: string;
  accountType: "User" | "Organization";
  suspended: boolean;
  repoSelection: "all" | "selected" | null;
};

export type GithubAppErrorCode =
  | "reconnect"
  | "denied"
  | "not_found"
  /** The user disconnected while this was in flight. */
  | "disconnected"
  /** GitHub answers for a new name: the repository was renamed or moved. */
  | "moved"
  /** The installation is suspended on GitHub. */
  | "suspended"
  /** The installation is fine, but the repository isn't among the ones chosen for it. */
  | "not_selected"
  | "rate_limited"
  | "unavailable"
  | "invalid";

export class GithubAppError extends Error {
  constructor(
    readonly code: GithubAppErrorCode,
    readonly status = 0
  ) {
    super(`GitHub App request failed: ${code}`);
    this.name = "GithubAppError";
  }
}

const API = "https://api.github.com";
const TIMEOUT_MS = 12_000;
const MAX_INSTALLATION_PAGES = 10;

function apiHeaders(bearer: string): Record<string, string> {
  return {
    Accept: "application/vnd.github+json",
    Authorization: `Bearer ${bearer}`,
    "User-Agent": "organic-llm",
    "X-GitHub-Api-Version": "2022-11-28",
  };
}

async function call(fetchImpl: FetchLike, url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchImpl(url, {
      ...init,
      cache: "no-store",
      redirect: init.redirect ?? "error",
      signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new GithubAppError("unavailable");
  }
}

export function errorFromStatus(response: Response): GithubAppError {
  const status = response.status;

  if (status === 429 || (status === 403 && response.headers.get("x-ratelimit-remaining") === "0")) {
    return new GithubAppError("rate_limited", status);
  }
  if (status === 401) return new GithubAppError("reconnect", status);
  if (status === 403) return new GithubAppError("denied", status);
  if (status === 404 || status === 422) return new GithubAppError("not_found", status);

  return new GithubAppError("unavailable", status);
}

async function json(response: Response): Promise<Record<string, unknown>> {
  const body = (await response.json().catch(() => null)) as unknown;

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new GithubAppError("invalid", response.status);
  }

  return body as Record<string, unknown>;
}

function seconds(value: unknown, now: number): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? now + value * 1000
    : null;
}

async function tokenRequest(
  config: GithubAppConfig,
  params: Record<string, string>,
  fetchImpl: FetchLike,
  now: number
): Promise<GithubUserTokens> {
  const response = await call(fetchImpl, "https://github.com/login/oauth/access_token", {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      ...params,
    }),
  });

  if (!response.ok && response.status !== 400) {
    // A 401 or 404 here is about the App's own credentials, which no user sign-in can fix.
    throw new GithubAppError(response.status === 429 ? "rate_limited" : "unavailable", response.status);
  }
  const body = await json(response);

  // GitHub answers a bad code or a spent refresh token with 200 and an `error` field. Any other
  // error, such as `incorrect_client_credentials`, says nothing about the user's sign-in.
  if (typeof body.access_token !== "string" || !body.access_token) {
    throw new GithubAppError(
      body.error === "bad_refresh_token" || body.error === "bad_verification_code"
        ? "reconnect"
        : "unavailable",
      response.status
    );
  }

  return {
    accessToken: body.access_token,
    refreshToken:
      typeof body.refresh_token === "string" && body.refresh_token ? body.refresh_token : null,
    expiresAt: seconds(body.expires_in, now),
    refreshExpiresAt: seconds(body.refresh_token_expires_in, now),
  };
}

export function exchangeGithubCode(
  config: GithubAppConfig,
  input: { code: string; redirectUri: string; verifier: string },
  fetchImpl: FetchLike,
  now = Date.now()
): Promise<GithubUserTokens> {
  return tokenRequest(
    config,
    { code: input.code, redirect_uri: input.redirectUri, code_verifier: input.verifier },
    fetchImpl,
    now
  );
}

export function refreshGithubUserToken(
  config: GithubAppConfig,
  refreshToken: string,
  fetchImpl: FetchLike,
  now = Date.now()
): Promise<GithubUserTokens> {
  return tokenRequest(
    config,
    { grant_type: "refresh_token", refresh_token: refreshToken },
    fetchImpl,
    now
  );
}

export async function readGithubUser(
  token: string,
  fetchImpl: FetchLike
): Promise<{ githubUserId: number; login: string }> {
  const response = await call(fetchImpl, `${API}/user`, { headers: apiHeaders(token) });

  if (!response.ok) throw errorFromStatus(response);
  const body = await json(response);

  if (typeof body.id !== "number" || typeof body.login !== "string") {
    throw new GithubAppError("invalid", response.status);
  }

  return { githubUserId: body.id, login: body.login };
}

/**
 * Every installation of this App the user can reach, and the only source an installation id is
 * ever trusted from. Ids from a setup callback or a query string are never used directly.
 */
export async function listGithubUserInstallations(
  config: GithubAppConfig,
  token: string,
  fetchImpl: FetchLike
): Promise<GithubInstallation[]> {
  const found: GithubInstallation[] = [];

  for (let page = 1; page <= MAX_INSTALLATION_PAGES; page++) {
    const response = await call(fetchImpl, `${API}/user/installations?per_page=100&page=${page}`, {
      headers: apiHeaders(token),
    });

    if (!response.ok) throw errorFromStatus(response);
    const body = await json(response);

    if (!Array.isArray(body.installations)) throw new GithubAppError("invalid", response.status);

    for (const entry of body.installations as Record<string, unknown>[]) {
      const account = entry?.account as Record<string, unknown> | undefined;
      const type = account?.type;

      if (
        typeof entry?.id !== "number" ||
        typeof account?.login !== "string" ||
        (type !== "User" && type !== "Organization") ||
        // A user token only lists this App's installations; check anyway.
        (entry.app_id !== undefined && String(entry.app_id) !== config.appId)
      ) {
        continue;
      }
      found.push({
        installationId: entry.id,
        accountId: typeof account.id === "number" ? account.id : null,
        accountLogin: account.login,
        accountType: type,
        suspended: Boolean(entry.suspended_at),
        repoSelection:
          entry.repository_selection === "all" || entry.repository_selection === "selected"
            ? entry.repository_selection
            : null,
      });
    }

    if (!response.headers.get("link")?.includes('rel="next"')) return found;
  }

  // A partial list would mark real installations missing.
  throw new GithubAppError("unavailable");
}

/** Repositories in one installation that this user can see. */
export async function countGithubInstallationRepos(
  token: string,
  installationId: number,
  fetchImpl: FetchLike
): Promise<number | null> {
  const response = await call(
    fetchImpl,
    `${API}/user/installations/${installationId}/repositories?per_page=1`,
    { headers: apiHeaders(token) }
  );

  if (!response.ok) return null;
  const body = await json(response).catch(() => null);

  return typeof body?.total_count === "number" ? body.total_count : null;
}

/**
 * Installation access can exceed what an organization member may see, so the user's own token
 * must be able to read the repository before a token is minted for it.
 */
export async function assertGithubUserCanRead(
  token: string,
  owner: string,
  repo: string,
  fetchImpl: FetchLike
): Promise<void> {
  const response = await call(
    fetchImpl,
    `${API}/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    { headers: apiHeaders(token), redirect: "manual" }
  );

  // Not followed: access and tokens here are all by name, so the caller must use the new one.
  if (response.status >= 300 && response.status < 400) throw new GithubAppError("moved");
  if (!response.ok) throw errorFromStatus(response);
  await response.body?.cancel().catch(() => undefined);
}

/**
 * A short-lived (≤1h) installation token narrowed to one repository and read-only permissions.
 * GitHub refuses (422) a repository outside the installation, so the mint is also the check.
 */
export async function mintGithubInstallationToken(
  config: GithubAppConfig,
  installationId: number,
  repo: string,
  fetchImpl: FetchLike,
  now = Date.now()
): Promise<{ token: string; expiresAt: number }> {
  let jwt: string;

  try {
    jwt = createGithubAppJwt(config.appId, config.privateKey, now);
  } catch {
    // A malformed private key is this deployment's fault. The original error may quote the key.
    throw new GithubAppError("unavailable");
  }
  const response = await call(
    fetchImpl,
    `${API}/app/installations/${installationId}/access_tokens`,
    {
      method: "POST",
      headers: {
        ...apiHeaders(jwt),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ repositories: [repo], permissions: GITHUB_APP_PERMISSIONS }),
    }
  );

  if (!response.ok) {
    // 422: the repository isn't selected for this installation. 401: the App's own credentials
    // were refused, which no user reconnect can fix. A 404 (installation gone) stays not_found.
    if (response.status === 422) throw new GithubAppError("not_selected", 422);
    if (response.status === 401) throw new GithubAppError("unavailable", 401);
    throw errorFromStatus(response);
  }
  const body = await json(response);

  if (typeof body.token !== "string" || !body.token) throw new GithubAppError("invalid");
  const expires = Date.parse(typeof body.expires_at === "string" ? body.expires_at : "");

  return { token: body.token, expiresAt: Number.isFinite(expires) ? expires : now + 50 * 60_000 };
}

/**
 * Asks GitHub to end a sign-in: `grant` ends every token this GitHub user has for the App,
 * `token` only the one given. Installations stay on GitHub either way.
 *
 * True only when GitHub confirms with a 204. GitHub needs a live token here, so a 404 or 422 means
 * "that token is no good", not "the grant is gone".
 */
export async function revokeGithubAccess(
  config: GithubAppConfig,
  scope: "grant" | "token",
  accessToken: string,
  fetchImpl: FetchLike
): Promise<boolean> {
  const basic = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64");
  const response = await call(
    fetchImpl,
    `${API}/applications/${encodeURIComponent(config.clientId)}/${scope}`,
    {
      method: "DELETE",
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Basic ${basic}`,
        "Content-Type": "application/json",
        "User-Agent": "organic-llm",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      body: JSON.stringify({ access_token: accessToken }),
    }
  );

  if (response.status === 204) return true;
  if (response.status === 404 || response.status === 422) return false;
  throw errorFromStatus(response);
}
