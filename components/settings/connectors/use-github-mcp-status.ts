"use client";

import useSWR from "swr";

export const GITHUB_MCP_ENDPOINT = "/api/profile/connectors/github/mcp";

/**
 * How long a status read stays fresh on the client. The connection only changes when the owner
 * connects, replaces or disconnects it here (each of those writes the server's answer straight into
 * the cache), so reopening Settings within a few minutes shows the last answer without a request.
 * After this window the card keeps showing the cached state and refreshes quietly behind it.
 */
export const GITHUB_MCP_STATUS_TTL_MS = 3 * 60_000;

export type GithubMcpConnectionRecord = {
  login: string;
  repos: string[];
  verifiedAt: string;
};

export type GithubMcpFailureCode =
  | "unauthorized"
  | "invalid"
  | "rate_limited"
  | "not_permitted"
  | "unavailable"
  | "not_verified";

export type GithubMcpResponse =
  | { ok: true; connection: GithubMcpConnectionRecord | null }
  | { ok: false; code: GithubMcpFailureCode };

export class GithubMcpStatusError extends Error {
  constructor(readonly code: GithubMcpFailureCode) {
    super(code);
  }
}

export function parseGithubMcpPayload(payload: unknown): GithubMcpResponse | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;

  if (record.ok === true) {
    const connection = record.connection;

    if (connection === null) {
      return { ok: true, connection: null };
    }
    if (
      connection &&
      typeof connection === "object" &&
      typeof (connection as GithubMcpConnectionRecord).login === "string" &&
      Array.isArray((connection as GithubMcpConnectionRecord).repos) &&
      typeof (connection as GithubMcpConnectionRecord).verifiedAt === "string"
    ) {
      const repos = (connection as GithubMcpConnectionRecord).repos.filter(
        (repo): repo is string => typeof repo === "string"
      );

      return {
        ok: true,
        connection: {
          login: (connection as GithubMcpConnectionRecord).login,
          repos,
          verifiedAt: (connection as GithubMcpConnectionRecord).verifiedAt,
        },
      };
    }

    return null;
  }

  if (record.ok === false && typeof record.code === "string") {
    return { ok: false, code: record.code as GithubMcpFailureCode };
  }

  return null;
}

type StatusKey = readonly ["github-mcp-status", string];

/**
 * The owner's GitHub agent connection, read once when the Connectors tab mounts and cached per
 * account. A failed refresh keeps the last known answer; with no answer yet, `error` is set and
 * `connection` stays undefined so the card never implies a disconnected account.
 */
export function useGithubMcpStatus(accountId: string | null, fetchImpl: typeof fetch) {
  const key: StatusKey = ["github-mcp-status", accountId ?? "signed-out"];
  const { data, error, mutate } = useSWR<
    GithubMcpConnectionRecord | null,
    GithubMcpStatusError,
    StatusKey
  >(
    key,
    async () => {
      const res = await fetchImpl(GITHUB_MCP_ENDPOINT, {
        method: "GET",
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      const payload = parseGithubMcpPayload(await res.json().catch(() => null));

      if (payload?.ok) return payload.connection;
      throw new GithubMcpStatusError(payload?.ok === false ? payload.code : "unavailable");
    },
    {
      dedupingInterval: GITHUB_MCP_STATUS_TTL_MS,
      focusThrottleInterval: GITHUB_MCP_STATUS_TTL_MS,
      revalidateOnFocus: true,
      revalidateOnReconnect: true,
      revalidateIfStale: true,
      keepPreviousData: false,
      shouldRetryOnError: false,
    }
  );

  return {
    /** `undefined` until the first answer for this account arrives. */
    connection: data,
    error: data === undefined ? error : undefined,
    /** Store an authoritative answer (from connect or disconnect) without another request. */
    setConnection: (next: GithubMcpConnectionRecord | null) => mutate(next, { revalidate: false }),
  };
}
