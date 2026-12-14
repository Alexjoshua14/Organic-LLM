"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Info,
  KeyRound,
  Link2,
  Unplug,
} from "lucide-react";

const MCP_ENDPOINT = "/api/profile/connectors/github/mcp";
const MAX_REPOS = 10;
const PAT_CREATE_URL = "https://github.com/settings/personal-access-tokens/new";
const PAT_MANAGE_URL = "https://github.com/settings/personal-access-tokens";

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

type GithubMcpSuccess = {
  ok: true;
  connection: GithubMcpConnectionRecord | null;
};

type GithubMcpFailure = {
  ok: false;
  code: GithubMcpFailureCode;
};

type GithubMcpResponse = GithubMcpSuccess | GithubMcpFailure;

export type GithubMcpConnectionProps = {
  /** Same-origin fetch override for tests. */
  fetchImpl?: typeof fetch;
  /** Clears in-progress token state when the signed-in account changes. */
  accountId?: string | null;
};

const FAILURE_COPY: Record<GithubMcpFailureCode, string> = {
  unauthorized: "Sign in to connect GitHub for agent access.",
  invalid:
    "That token or repository list isn’t valid. Check the fine-grained token and owner/repo names.",
  rate_limited: "GitHub rate-limited this check. Try again in a few minutes.",
  not_permitted: "This token can’t access one or more of those repositories.",
  unavailable: "GitHub agent access isn’t available right now.",
  not_verified: "Couldn’t verify that token against the selected repositories.",
};

function failureMessage(code: string | undefined): string {
  if (code && Object.hasOwn(FAILURE_COPY, code)) {
    return FAILURE_COPY[code as GithubMcpFailureCode];
  }

  return "Couldn’t update GitHub agent access. Please try again.";
}

function parseReposText(raw: string): string[] {
  const seen = new Set<string>();
  const repos: string[] = [];

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim().toLowerCase();

    if (!trimmed) continue;
    if (seen.has(trimmed)) continue;
    seen.add(trimmed);
    repos.push(trimmed);
  }

  return repos;
}

function isRepoLine(value: string): boolean {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value);
}

function parsePayload(payload: unknown): GithubMcpResponse | null {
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

export function GithubMcpConnection({ fetchImpl, accountId = null }: GithubMcpConnectionProps) {
  const doFetch = fetchImpl ?? fetch;
  const baseId = useId();
  const tokenFieldId = `${baseId}-token`;
  const reposFieldId = `${baseId}-repos`;

  const [expanded, setExpanded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [statusLoading, setStatusLoading] = useState(false);
  const [connection, setConnection] = useState<GithubMcpConnectionRecord | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [token, setToken] = useState("");
  const [reposText, setReposText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const requestSeq = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const tokenRef = useRef("");

  const clearToken = useCallback(() => {
    tokenRef.current = "";
    setToken("");
  }, []);

  const closeForm = useCallback(() => {
    setFormOpen(false);
    clearToken();
    setError(null);
  }, [clearToken]);

  const applyConnection = useCallback((next: GithubMcpConnectionRecord | null) => {
    setLoadFailed(false);
    setConnection(next);
    setReposText(next?.repos?.length ? next.repos.join("\n") : "");
  }, []);

  const runRequest = useCallback(
    async (init?: RequestInit): Promise<GithubMcpResponse | null> => {
      abortRef.current?.abort();
      const controller = new AbortController();

      abortRef.current = controller;
      const seq = ++requestSeq.current;

      try {
        const res = await doFetch(MCP_ENDPOINT, {
          ...init,
          cache: "no-store",
          signal: controller.signal,
          headers: {
            Accept: "application/json",
            ...(init?.body ? { "Content-Type": "application/json" } : {}),
            ...(init?.headers ?? {}),
          },
        });

        if (seq !== requestSeq.current) return null;

        const payload = parsePayload(await res.json().catch(() => null));

        if (seq !== requestSeq.current) return null;

        return payload;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return null;
        }
        if (seq !== requestSeq.current) return null;

        return { ok: false, code: "unavailable" };
      }
    },
    [doFetch]
  );

  useEffect(() => {
    clearToken();
    setFormOpen(false);
    setError(null);
    setStatusMessage(null);
    setLoadFailed(false);
    setBusy(false);
    applyConnection(null);

    if (!expanded) {
      setStatusLoading(false);

      return () => {
        abortRef.current?.abort();
        clearToken();
      };
    }

    let cancelled = false;

    async function loadStatus() {
      setStatusLoading(true);

      const payload = await runRequest({ method: "GET" });

      if (cancelled) return;

      if (payload?.ok) {
        applyConnection(payload.connection);
      } else {
        applyConnection(null);
        setError(failureMessage(payload?.ok === false ? payload.code : "unavailable"));
        setLoadFailed(true);
      }
      setStatusLoading(false);
    }

    void loadStatus();

    return () => {
      cancelled = true;
      abortRef.current?.abort();
      clearToken();
    };
  }, [accountId, applyConnection, clearToken, expanded, runRequest]);

  const openConnectForm = useCallback(() => {
    setFormOpen(true);
    setError(null);
    setStatusMessage(null);
    clearToken();
    if (!connection) {
      setReposText("");
    } else {
      setReposText(connection.repos.join("\n"));
    }
  }, [clearToken, connection]);

  const handleCancel = useCallback(() => {
    closeForm();
    if (connection) {
      setReposText(connection.repos.join("\n"));
    } else {
      setReposText("");
    }
  }, [closeForm, connection]);

  const handleSubmit = useCallback(async () => {
    const repos = parseReposText(reposText);
    const trimmedToken = tokenRef.current.trim();

    setError(null);
    setStatusMessage(null);

    if (!trimmedToken) {
      setError("Paste a fine-grained personal access token to continue.");

      return;
    }
    if (repos.length === 0) {
      setError("Add at least one repository as owner/repo.");

      return;
    }
    if (repos.length > MAX_REPOS) {
      setError("Choose up to ten repositories. Remove a few and try again.");

      return;
    }
    if (repos.some((repo) => !isRepoLine(repo))) {
      setError("Each repository must look like owner/repo.");

      return;
    }

    setBusy(true);

    clearToken();
    const payload = await runRequest({
      method: "POST",
      body: JSON.stringify({ token: trimmedToken, repos }),
    });

    if (!payload) {
      setBusy(false);

      return;
    }

    if (!payload.ok) {
      setError(failureMessage(payload.code));
      setBusy(false);

      return;
    }

    applyConnection(payload.connection);
    setFormOpen(false);
    setStatusMessage(
      payload.connection
        ? `Connected as @${payload.connection.login} for agent access.`
        : "GitHub agent access updated."
    );
    setBusy(false);
  }, [applyConnection, clearToken, reposText, runRequest]);

  const handleDisconnect = useCallback(async () => {
    setBusy(true);
    setError(null);
    setStatusMessage(null);
    clearToken();
    setFormOpen(false);

    const payload = await runRequest({ method: "DELETE" });

    if (!payload) {
      setBusy(false);

      return;
    }

    if (!payload.ok) {
      setError(failureMessage(payload.code));
      setBusy(false);

      return;
    }

    applyConnection(null);
    setReposText("");
    setStatusMessage("Disconnected GitHub agent access.");
    setBusy(false);
  }, [applyConnection, clearToken, runRequest]);

  const connected = Boolean(connection);
  const replacing = connected && formOpen;

  return (
    <div className="mt-3 min-w-0 space-y-3 rounded-xl border border-border/60 bg-background/80 p-4 organic-focus-scope">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-medium text-foreground">
          <span className="flex size-8 items-center justify-center rounded-lg border border-border/60 bg-background">
            <KeyRound aria-hidden="true" className="size-4" />
          </span>
          GitHub agent access
        </div>
        <button
          aria-expanded={expanded}
          disabled={busy}
          aria-label={
            expanded ? "Hide GitHub agent access details" : "Show GitHub agent access details"
          }
          className="inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full px-3 text-xs font-medium organic-focus organic-lumen-interactive"
          type="button"
          onClick={() => setExpanded((value) => !value)}
        >
          <span className="sr-only sm:not-sr-only">
            {expanded ? "Hide details" : "Show details"}
          </span>
          <ChevronDown className={expanded ? "size-4 rotate-180" : "size-4"} aria-hidden="true" />
        </button>
      </div>

      {!expanded ? (
        <p className="text-xs text-muted-foreground">
          Let Arcadia read code, pull requests and checks in repositories you select. Main chat also
          supports these reads for admins.
        </p>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
          {statusLoading ? (
            <span>Checking…</span>
          ) : loadFailed ? (
            <span>Connection status unknown. Disconnect here or revoke your token on GitHub.</span>
          ) : connected ? (
            <span className="inline-flex items-center gap-2 break-all text-foreground">
              <CheckCircle2 aria-hidden="true" className="size-4 shrink-0" />
              Connected · @{connection?.login}
            </span>
          ) : (
            <span>No agent token</span>
          )}
          <span>GitHub MCP · Read-only · Encrypted on the server</span>
        </div>
      )}

      {expanded && (
        <>
          {connected && connection && !formOpen && (
            <div className="space-y-2 border-t border-border/60 pt-4">
              <p className="text-xs font-medium text-foreground">Selected repositories</p>
              <ul className="space-y-stack-xs">
                {connection.repos.map((repo) => (
                  <li key={repo} className="break-all font-mono text-xs text-muted-foreground">
                    {repo}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-muted-foreground">
                Verified {new Date(connection.verifiedAt).toLocaleString()}
              </p>
            </div>
          )}

          {!statusLoading && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
              {!loadFailed && (!connected || formOpen) && (
                <a
                  className="inline-flex min-h-10 items-center gap-1 rounded-lg font-medium text-foreground underline underline-offset-4 organic-focus"
                  href={PAT_CREATE_URL}
                  rel="noreferrer"
                  target="_blank"
                  aria-label="GitHub fine-grained tokens"
                >
                  Create a token on GitHub <ExternalLink className="size-3" aria-hidden="true" />
                </a>
              )}
              <a
                className="inline-flex min-h-10 items-center gap-1 rounded-lg text-muted-foreground organic-focus hover:text-foreground"
                href={PAT_MANAGE_URL}
                rel="noreferrer"
                target="_blank"
                aria-label="Personal access tokens"
              >
                Manage or revoke tokens <ExternalLink className="size-3" aria-hidden="true" />
              </a>
            </div>
          )}

          {formOpen && (
            <div className="space-y-4 border-t border-border/60 pt-4">
              <div className="space-y-stack-xs">
                <label className="text-xs font-medium text-foreground" htmlFor={tokenFieldId}>
                  Fine-grained personal access token
                </label>
                <input
                  autoComplete="off"
                  className="w-full rounded-lg border border-border bg-background px-inset-md py-inset-sm text-sm text-foreground placeholder:text-muted-foreground/60 outline-none organic-focus"
                  id={tokenFieldId}
                  disabled={busy}
                  maxLength={260}
                  placeholder="github_pat_…"
                  spellCheck={false}
                  type="password"
                  value={token}
                  onChange={(event) => {
                    const next = event.target.value;

                    tokenRef.current = next;
                    setToken(next);
                  }}
                />
              </div>

              <div className="space-y-stack-xs">
                <label className="text-xs font-medium text-foreground" htmlFor={reposFieldId}>
                  Repositories{" "}
                  <span className="font-normal text-muted-foreground">
                    (owner/repo, one per line, up to {MAX_REPOS})
                  </span>
                </label>
                <textarea
                  className="min-h-24 w-full resize-y rounded-lg border border-border bg-background px-inset-md py-inset-sm font-mono text-sm text-foreground placeholder:text-muted-foreground/60 outline-none organic-focus"
                  id={reposFieldId}
                  disabled={busy}
                  maxLength={2048}
                  placeholder={"example/site\nexample/docs"}
                  spellCheck={false}
                  value={reposText}
                  onChange={(event) => setReposText(event.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  Choose the same repositories when you create the token. Grant read access to
                  Contents, Pull requests, Checks and Commit statuses.
                </p>
              </div>

              <div className="flex flex-col gap-inline-sm sm:flex-row sm:flex-wrap">
                <button
                  aria-label={
                    replacing ? "Save GitHub agent access" : "Confirm GitHub agent access"
                  }
                  className="inline-flex min-h-11 items-center justify-center gap-inline-sm rounded-lg border border-border bg-foreground px-inset-md py-inset-sm text-xs font-medium text-background transition-opacity organic-focus organic-lumen-interactive hover:opacity-90 disabled:opacity-50"
                  disabled={busy}
                  type="button"
                  onClick={() => void handleSubmit()}
                >
                  <Link2 aria-hidden="true" className={`size-3.5 ${busy ? "animate-pulse" : ""}`} />
                  {busy ? "Verifying…" : replacing ? "Replace connection" : "Connect"}
                </button>
                <button
                  aria-label="Cancel GitHub agent access form"
                  className="inline-flex min-h-11 items-center justify-center gap-inline-sm rounded-lg border border-border bg-muted/40 px-inset-md py-inset-sm text-xs font-medium text-foreground transition-colors organic-focus organic-lumen-interactive hover:text-foreground disabled:opacity-50"
                  disabled={busy}
                  type="button"
                  onClick={handleCancel}
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          {!statusLoading && !formOpen && (
            <div className="flex flex-col gap-inline-sm sm:flex-row sm:flex-wrap">
              {connected || loadFailed ? (
                <>
                  {connected && (
                    <button
                      aria-label="Replace GitHub agent access token"
                      className="inline-flex min-h-11 items-center justify-center gap-inline-sm rounded-lg border border-border bg-muted/40 px-inset-md py-inset-sm text-xs font-medium text-foreground transition-colors organic-focus organic-lumen-interactive hover:text-foreground disabled:opacity-50"
                      disabled={busy || statusLoading}
                      type="button"
                      onClick={openConnectForm}
                    >
                      <KeyRound aria-hidden="true" className="size-3.5" />
                      Replace token
                    </button>
                  )}
                  <button
                    aria-label="Disconnect GitHub agent access"
                    className="inline-flex min-h-11 items-center justify-center gap-inline-sm rounded-lg border border-border bg-muted/40 px-inset-md py-inset-sm text-xs font-medium text-foreground transition-colors organic-focus organic-lumen-interactive hover:text-foreground disabled:opacity-50"
                    disabled={busy || statusLoading}
                    type="button"
                    onClick={() => void handleDisconnect()}
                  >
                    <Unplug aria-hidden="true" className="size-3.5" />
                    {busy ? "Disconnecting…" : "Disconnect"}
                  </button>
                </>
              ) : (
                <button
                  aria-label="Connect GitHub agent access"
                  className="inline-flex w-full items-center justify-center gap-inline-sm rounded-lg border border-border bg-foreground px-inset-md py-inset-sm text-xs font-medium text-background transition-opacity sm:w-auto organic-focus organic-lumen-interactive hover:opacity-90 disabled:opacity-50"
                  disabled={busy || statusLoading}
                  type="button"
                  onClick={openConnectForm}
                >
                  <Link2 aria-hidden="true" className="size-3.5" />
                  Connect for agents
                </button>
              )}
            </div>
          )}

          {statusMessage && (
            <div
              className="flex items-start gap-inline-sm py-inset-sm text-xs text-foreground"
              role="status"
            >
              <CheckCircle2 aria-hidden="true" className="mt-stack-xs size-3.5 shrink-0" />
              <p>{statusMessage}</p>
            </div>
          )}

          {error && (
            <div
              className="flex items-start gap-inline-sm py-inset-sm text-xs text-destructive"
              role="alert"
            >
              <Info aria-hidden="true" className="mt-stack-xs size-3.5 shrink-0" />
              <p>{error}</p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default GithubMcpConnection;
