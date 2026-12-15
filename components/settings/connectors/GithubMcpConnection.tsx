"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import {
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  GitBranch,
  Info,
  KeyRound,
  Link2,
  Unplug,
} from "lucide-react";

import {
  GITHUB_MCP_ENDPOINT,
  parseGithubMcpPayload,
  useGithubMcpStatus,
  type GithubMcpConnectionRecord,
  type GithubMcpFailureCode,
  type GithubMcpResponse,
} from "./use-github-mcp-status";

import {
  CONNECTOR_STATUS_EXIT_SECONDS,
  CONNECTOR_STATUS_SETTLE_SECONDS,
} from "@/components/chat/connector-activity-motion";
import { cn } from "@/lib/utils";

export type { GithubMcpConnectionRecord, GithubMcpFailureCode } from "./use-github-mcp-status";

const MAX_REPOS = 10;
const PAT_CREATE_URL = "https://github.com/settings/personal-access-tokens/new";
const PAT_MANAGE_URL = "https://github.com/settings/personal-access-tokens";

const SECONDARY_BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-inline-sm rounded-lg border border-border bg-muted/40 px-inset-md py-inset-sm text-xs font-medium text-foreground transition-colors organic-focus organic-lumen-interactive hover:text-foreground disabled:opacity-50";
const PRIMARY_BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-inline-sm rounded-lg border border-border bg-foreground px-inset-md py-inset-sm text-xs font-medium text-background transition-opacity organic-focus organic-lumen-interactive hover:opacity-90 disabled:opacity-50";
const FIELD =
  "w-full rounded-lg border border-border bg-background px-inset-md py-inset-sm text-sm text-foreground placeholder:text-muted-foreground/60 outline-none organic-focus";
const QUIET_LINK =
  "inline-flex min-h-11 items-center gap-inline-xs rounded-lg text-xs text-muted-foreground organic-focus hover:text-foreground";

export type GithubMcpConnectionProps = {
  /** Same-origin fetch override for tests. */
  fetchImpl?: typeof fetch;
  /** Scopes the cached status and clears in-progress token state when the account changes. */
  accountId?: string | null;
  /** Public profile handle, shown in the summary when agent access is off. */
  profileHandle?: string | null;
  /** Public profile controls, shown behind the same disclosure. */
  profile?: ReactNode;
};

const FAILURE_COPY: Record<GithubMcpFailureCode, string> = {
  unauthorized: "Sign in to connect GitHub.",
  invalid: "Check the token and owner/repo names.",
  rate_limited: "GitHub rate-limited this check. Try again shortly.",
  not_permitted: "This token can’t access one or more of those repositories.",
  unavailable: "GitHub agent access isn’t available right now.",
  not_verified: "Couldn’t verify that token against those repositories.",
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

type SummaryState = "checking" | "unknown" | "connected" | "off";

function summaryText(
  state: SummaryState,
  connection: GithubMcpConnectionRecord | null | undefined,
  profileHandle: string | null | undefined
): string {
  if (state === "checking") return "Checking…";
  if (state === "connected" && connection) {
    const count = connection.repos.length;

    return `@${connection.login} · ${count} ${count === 1 ? "repo" : "repos"} for agents`;
  }
  const lead = profileHandle ? `@${profileHandle} · ` : "";

  return state === "unknown" ? `${lead}Agent status unknown` : `${lead}Agents not connected`;
}

/**
 * One GitHub card for the Connectors tab: a one-line summary (checked in the background when the
 * tab opens), with agent access and the public profile behind a single disclosure.
 */
export function GithubMcpConnection({
  fetchImpl,
  accountId = null,
  profileHandle = null,
  profile,
}: GithubMcpConnectionProps) {
  const doFetch = fetchImpl ?? fetch;
  const baseId = useId();
  const tokenFieldId = `${baseId}-token`;
  const reposFieldId = `${baseId}-repos`;
  const detailsId = `${baseId}-details`;
  const reduceMotion = useReducedMotion();

  const { connection, error: statusError, setConnection } = useGithubMcpStatus(accountId, doFetch);

  const [expanded, setExpanded] = useState(false);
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

  const runRequest = useCallback(
    async (init: RequestInit): Promise<GithubMcpResponse | null> => {
      abortRef.current?.abort();
      const controller = new AbortController();

      abortRef.current = controller;
      const seq = ++requestSeq.current;

      try {
        const res = await doFetch(GITHUB_MCP_ENDPOINT, {
          ...init,
          cache: "no-store",
          signal: controller.signal,
          headers: {
            Accept: "application/json",
            ...(init.body ? { "Content-Type": "application/json" } : {}),
          },
        });

        if (seq !== requestSeq.current) return null;

        const payload = parseGithubMcpPayload(await res.json().catch(() => null));

        if (seq !== requestSeq.current) return null;

        return payload;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return null;
        if (seq !== requestSeq.current) return null;

        return { ok: false, code: "unavailable" };
      }
    },
    [doFetch]
  );

  // A different account never inherits a draft token, an open form or a pending write.
  useEffect(() => {
    clearToken();
    setFormOpen(false);
    setReposText("");
    setError(null);
    setStatusMessage(null);
    setBusy(false);

    return () => {
      abortRef.current?.abort();
      clearToken();
    };
  }, [accountId, clearToken]);

  const openConnectForm = useCallback(() => {
    setFormOpen(true);
    setError(null);
    setStatusMessage(null);
    clearToken();
    setReposText(connection?.repos.join("\n") ?? "");
  }, [clearToken, connection]);

  const handleCancel = useCallback(() => {
    setFormOpen(false);
    clearToken();
    setError(null);
    setReposText("");
  }, [clearToken]);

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

    // The POST verified the token against GitHub, so its answer is the fresh status.
    void setConnection(payload.connection);
    setFormOpen(false);
    setReposText("");
    setStatusMessage(
      payload.connection
        ? `Connected as @${payload.connection.login}.`
        : "GitHub agent access updated."
    );
    setBusy(false);
  }, [clearToken, reposText, runRequest, setConnection]);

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

    void setConnection(null);
    setReposText("");
    setStatusMessage("Disconnected GitHub agent access.");
    setBusy(false);
  }, [clearToken, runRequest, setConnection]);

  const state: SummaryState =
    connection === undefined
      ? statusError
        ? "unknown"
        : "checking"
      : connection
        ? "connected"
        : "off";
  const replacing = state === "connected" && formOpen;
  const fade = {
    initial: reduceMotion ? false : { opacity: 0 },
    animate: {
      opacity: 1,
      transition: { duration: CONNECTOR_STATUS_SETTLE_SECONDS, ease: "easeOut" },
    },
    exit: {
      opacity: 0,
      transition: { duration: reduceMotion ? 0 : CONNECTOR_STATUS_EXIT_SECONDS, ease: "easeIn" },
    },
  } as const;

  return (
    <div className="min-w-0 space-y-stack-xs rounded-lg border border-border/60 bg-muted/10 p-inset-lg organic-focus-scope">
      <div className="flex min-h-11 items-center justify-between gap-inline-sm">
        <div className="flex min-w-0 flex-1 items-center gap-inline-sm text-xs">
          <GitBranch aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="shrink-0 font-medium text-foreground">GitHub</span>
          {/* Both states share one grid cell, so checking → known is a crossfade, never a reflow. */}
          <div aria-live="polite" className="grid min-w-0 flex-1">
            <AnimatePresence initial={false}>
              <motion.span
                key={state}
                {...fade}
                className={cn(
                  "col-start-1 row-start-1 truncate text-muted-foreground",
                  state === "connected" && "text-foreground",
                  state === "checking" && "animate-pulse motion-reduce:animate-none"
                )}
              >
                {summaryText(state, connection, profileHandle)}
              </motion.span>
            </AnimatePresence>
          </div>
        </div>
        <button
          aria-controls={expanded ? detailsId : undefined}
          aria-expanded={expanded}
          aria-label={expanded ? "Hide GitHub details" : "Show GitHub details"}
          className="inline-flex min-h-11 shrink-0 items-center gap-inline-sm rounded-full px-inset-sm text-xs font-medium organic-focus organic-lumen-interactive"
          type="button"
          onClick={() => setExpanded((value) => !value)}
        >
          <ChevronDown
            aria-hidden="true"
            className={cn(
              "size-4 transition-transform motion-reduce:transition-none",
              expanded && "rotate-180"
            )}
          />
        </button>
      </div>

      {expanded && (
        <div className="space-y-stack-md border-t border-border/60 pt-inset-md" id={detailsId}>
          <div className="space-y-stack-sm">
            <p className="text-xs font-medium text-foreground">Agent access · read-only</p>

            {state === "connected" && connection && !formOpen && (
              <ul className="flex flex-wrap gap-inline-sm">
                {connection.repos.map((repo) => (
                  <li key={repo} className="break-all font-mono text-xs text-muted-foreground">
                    {repo}
                  </li>
                ))}
              </ul>
            )}

            {state === "unknown" && !formOpen && (
              <p className="text-xs text-muted-foreground">
                {failureMessage(statusError?.code)} You can still disconnect.
              </p>
            )}

            {formOpen && (
              <div className="space-y-stack-sm">
                <div className="space-y-stack-xs">
                  <label className="text-xs font-medium text-foreground" htmlFor={tokenFieldId}>
                    Fine-grained personal access token
                  </label>
                  <input
                    autoComplete="off"
                    className={FIELD}
                    disabled={busy}
                    id={tokenFieldId}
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
                    className={cn(FIELD, "min-h-24 resize-y font-mono")}
                    disabled={busy}
                    id={reposFieldId}
                    maxLength={2048}
                    placeholder={"example/site\nexample/docs"}
                    spellCheck={false}
                    value={reposText}
                    onChange={(event) => setReposText(event.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    Read access to Contents, Pull requests, Checks and Commit statuses.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-inline-sm">
                  <button
                    aria-label={
                      replacing ? "Save GitHub agent access" : "Confirm GitHub agent access"
                    }
                    className={PRIMARY_BUTTON}
                    disabled={busy}
                    type="button"
                    onClick={() => void handleSubmit()}
                  >
                    <Link2
                      aria-hidden="true"
                      className={cn("size-3.5", busy && "animate-pulse motion-reduce:animate-none")}
                    />
                    {busy ? "Verifying…" : replacing ? "Replace" : "Connect"}
                  </button>
                  <button
                    aria-label="Cancel GitHub agent access form"
                    className={SECONDARY_BUTTON}
                    disabled={busy}
                    type="button"
                    onClick={handleCancel}
                  >
                    Cancel
                  </button>
                  <a
                    aria-label="GitHub fine-grained tokens"
                    className={QUIET_LINK}
                    href={PAT_CREATE_URL}
                    rel="noreferrer"
                    target="_blank"
                  >
                    Create token <ExternalLink aria-hidden="true" className="size-3" />
                  </a>
                </div>
              </div>
            )}

            {/* Holds the action row's height until the first answer, so nothing below moves. */}
            {!formOpen && state === "checking" && <div aria-hidden="true" className="min-h-11" />}

            {!formOpen && state !== "checking" && (
              <div className="flex flex-wrap items-center gap-inline-sm">
                {state === "off" ? (
                  <button
                    aria-label="Connect GitHub agent access"
                    className={PRIMARY_BUTTON}
                    disabled={busy}
                    type="button"
                    onClick={openConnectForm}
                  >
                    <Link2 aria-hidden="true" className="size-3.5" />
                    Connect
                  </button>
                ) : (
                  <>
                    {state === "connected" && (
                      <button
                        aria-label="Replace GitHub agent access token"
                        className={SECONDARY_BUTTON}
                        disabled={busy}
                        type="button"
                        onClick={openConnectForm}
                      >
                        <KeyRound aria-hidden="true" className="size-3.5" />
                        Replace token
                      </button>
                    )}
                    <button
                      aria-label="Disconnect GitHub agent access"
                      className={SECONDARY_BUTTON}
                      disabled={busy}
                      type="button"
                      onClick={() => void handleDisconnect()}
                    >
                      <Unplug aria-hidden="true" className="size-3.5" />
                      {busy ? "Disconnecting…" : "Disconnect"}
                    </button>
                    <a
                      aria-label="Personal access tokens"
                      className={QUIET_LINK}
                      href={PAT_MANAGE_URL}
                      rel="noreferrer"
                      target="_blank"
                    >
                      Revoke on GitHub <ExternalLink aria-hidden="true" className="size-3" />
                    </a>
                  </>
                )}
              </div>
            )}

            {statusMessage && (
              <div className="flex items-start gap-inline-sm text-xs text-foreground" role="status">
                <CheckCircle2 aria-hidden="true" className="size-3.5 shrink-0" />
                <p>{statusMessage}</p>
              </div>
            )}

            {error && (
              <div className="flex items-start gap-inline-sm text-xs text-destructive" role="alert">
                <Info aria-hidden="true" className="size-3.5 shrink-0" />
                <p>{error}</p>
              </div>
            )}
          </div>

          {profile && (
            <div className="space-y-stack-sm border-t border-border/60 pt-inset-md">
              <p className="text-xs font-medium text-foreground">Public profile</p>
              {profile}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default GithubMcpConnection;
