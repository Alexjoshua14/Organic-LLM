"use client";

import useSWR from "swr";

export const GITHUB_STATUS_ENDPOINT = "/api/profile/connectors/github/status";
export const GITHUB_CONNECT_HREF = "/api/profile/connectors/github/connect";
export const GITHUB_ADD_ORG_HREF = "/api/profile/connectors/github/connect?intent=add-org";
export const GITHUB_DISCONNECT_ENDPOINT = "/api/profile/connectors/github/disconnect";

/**
 * How long a status read stays fresh on the client. Each read reconciles with GitHub, and
 * webhooks keep the server current, so reopening Settings within a few minutes shows the last
 * answer without a request. After this window the card keeps showing the cached state and
 * refreshes quietly behind it.
 */
export const GITHUB_STATUS_TTL_MS = 3 * 60_000;

export type GithubAccountStatus = {
  installationId: number;
  login: string;
  type: "User" | "Organization";
  status: "active" | "suspended" | "removed";
  repoSelection: "all" | "selected" | null;
  repoCount: number | null;
  since: string;
  manageUrl: string;
};

export type GithubStatus = {
  state: "unconfigured" | "disconnected" | "connected" | "reconnect" | "unavailable";
  login: string | null;
  legacy: boolean;
  pendingOrgRequest: boolean;
  accounts: GithubAccountStatus[];
};

const STATES = new Set<GithubStatus["state"]>([
  "unconfigured",
  "disconnected",
  "connected",
  "reconnect",
  "unavailable",
]);

function parseAccount(value: unknown): GithubAccountStatus | null {
  const a = value as Partial<GithubAccountStatus> | null;

  if (
    !a ||
    typeof a.installationId !== "number" ||
    typeof a.login !== "string" ||
    (a.type !== "User" && a.type !== "Organization") ||
    (a.status !== "active" && a.status !== "suspended" && a.status !== "removed") ||
    typeof a.since !== "string" ||
    typeof a.manageUrl !== "string" ||
    !a.manageUrl.startsWith("https://github.com/")
  ) {
    return null;
  }

  return {
    installationId: a.installationId,
    login: a.login,
    type: a.type,
    status: a.status,
    repoSelection:
      a.repoSelection === "all" || a.repoSelection === "selected" ? a.repoSelection : null,
    repoCount: typeof a.repoCount === "number" ? a.repoCount : null,
    since: a.since,
    manageUrl: a.manageUrl,
  };
}

export function parseGithubStatus(payload: unknown): GithubStatus | null {
  const status = (payload as { ok?: unknown; status?: Partial<GithubStatus> } | null)?.status;

  if (!status || !STATES.has(status.state as GithubStatus["state"])) return null;

  return {
    state: status.state as GithubStatus["state"],
    login: typeof status.login === "string" ? status.login : null,
    legacy: status.legacy === true,
    pendingOrgRequest: status.pendingOrgRequest === true,
    accounts: Array.isArray(status.accounts)
      ? status.accounts.flatMap((entry) => parseAccount(entry) ?? [])
      : [],
  };
}

type StatusKey = readonly ["github-status", string];

/**
 * The account's GitHub connection, checked once when the Connectors tab mounts and cached per
 * account. A failed refresh keeps the last known answer; with no answer yet, `error` is set and
 * `status` stays undefined so the card never implies a disconnected account.
 */
export function useGithubStatus(accountId: string | null, fetchImpl: typeof fetch) {
  const key: StatusKey = ["github-status", accountId ?? "signed-out"];
  const { data, error, mutate } = useSWR<GithubStatus, Error, StatusKey>(
    key,
    async () => {
      const res = await fetchImpl(GITHUB_STATUS_ENDPOINT, {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const status = parseGithubStatus(await res.json().catch(() => null));

      if (!status) throw new Error("unavailable");

      return status;
    },
    {
      dedupingInterval: GITHUB_STATUS_TTL_MS,
      focusThrottleInterval: GITHUB_STATUS_TTL_MS,
      revalidateOnFocus: true,
      revalidateOnReconnect: true,
      revalidateIfStale: true,
      keepPreviousData: false,
      shouldRetryOnError: false,
    }
  );

  return {
    /** `undefined` until the first answer for this account arrives. */
    status: data,
    error: data === undefined ? error : undefined,
    /** Store an authoritative answer (from a disconnect) without another request. */
    setStatus: (next: GithubStatus) => mutate(next, { revalidate: false }),
    /** Re-check now, ignoring the TTL (after returning from GitHub). */
    refresh: () => mutate(),
  };
}
