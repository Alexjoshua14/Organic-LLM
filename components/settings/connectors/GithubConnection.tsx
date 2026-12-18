"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronDown, ExternalLink, GitBranch, Info, Link2, Plus, Unplug } from "lucide-react";

import {
  GITHUB_ADD_ORG_HREF,
  GITHUB_CONNECT_HREF,
  GITHUB_DISCONNECT_ENDPOINT,
  parseGithubStatus,
  useGithubStatus,
  type GithubAccountStatus,
  type GithubStatus,
} from "./use-github-status";

import {
  CONNECTOR_STATUS_EXIT_SECONDS,
  CONNECTOR_STATUS_SETTLE_SECONDS,
} from "@/components/chat/connector-activity-motion";
import { SettingsHelp } from "@/components/settings/settings-help";
import { cn } from "@/lib/utils";

export type { GithubAccountStatus, GithubStatus } from "./use-github-status";

const PAT_MANAGE_URL = "https://github.com/settings/personal-access-tokens";
const AUTHORIZATIONS_URL = "https://github.com/settings/apps/authorizations";

const SECONDARY_BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-inline-sm rounded-lg border border-border bg-muted/40 px-inset-md py-inset-sm text-xs font-medium text-foreground transition-colors organic-focus organic-lumen-interactive hover:text-foreground disabled:opacity-50";
const PRIMARY_BUTTON =
  "inline-flex min-h-11 shrink-0 items-center justify-center gap-inline-sm rounded-lg border border-border bg-foreground px-inset-md py-inset-sm text-xs font-medium text-background transition-opacity organic-focus organic-lumen-interactive hover:opacity-90 disabled:opacity-50";
const QUIET_LINK =
  "inline-flex min-h-11 shrink-0 items-center gap-inline-xs rounded-lg px-inset-sm text-xs text-muted-foreground organic-focus hover:text-foreground";

export type GithubConnectionProps = {
  /** Same-origin fetch override for tests. */
  fetchImpl?: typeof fetch;
  /** Scopes the cached status when the signed-in account changes. */
  accountId?: string | null;
  /** Public profile handle, shown in the summary when GitHub isn't connected. */
  profileHandle?: string | null;
  /** Public profile controls, shown behind the same disclosure. */
  profile?: ReactNode;
};

/** `?github=` results from connect, callback and disconnect. */
const RESULT_COPY: Record<string, { text: string; error?: boolean }> = {
  connected: { text: "GitHub connected." },
  pending: { text: "Requested. It appears here once an organization owner approves." },
  denied: { text: "Cancelled on GitHub. Nothing changed." },
  "rate-limited": { text: "Too many attempts. Try again shortly.", error: true },
  unconfigured: { text: "GitHub isn’t available on this deployment yet.", error: true },
  error: { text: "Couldn’t connect GitHub. Try again.", error: true },
};

type SummaryState = "checking" | "unknown" | GithubStatus["state"];

function repoLabel(accounts: GithubAccountStatus[]): string {
  const active = accounts.filter((account) => account.status === "active");

  if (!active.length) return "No repos yet";
  if (active.some((account) => account.repoCount === null && account.repoSelection === "all")) {
    return "All repos";
  }
  const total = active.reduce((sum, account) => sum + (account.repoCount ?? 0), 0);

  return `${total} ${total === 1 ? "repo" : "repos"}`;
}

function summaryText(
  state: SummaryState,
  status: GithubStatus | undefined,
  profileHandle: string | null
): string {
  const lead = status?.login ? `@${status.login}` : profileHandle ? `@${profileHandle}` : "";
  const join = (text: string) => (lead ? `${lead} · ${text}` : text);

  switch (state) {
    case "checking":
      return "Checking…";
    case "unknown":
      return join("Status unknown");
    case "connected": {
      const orgs = (status?.accounts ?? []).filter(
        (account) => account.status === "active" && account.type === "Organization"
      ).length;

      return join(
        `${orgs ? `+${orgs} ${orgs === 1 ? "org" : "orgs"} · ` : ""}${repoLabel(status?.accounts ?? [])}`
      );
    }
    case "reconnect":
      return join("Reconnect needed");
    case "unavailable":
      return join("Couldn’t check GitHub");
    case "unconfigured":
      return "Not available here";
    default:
      return join("Not connected");
  }
}

function accountMeta(account: GithubAccountStatus): string {
  if (account.status === "removed") return "Removed on GitHub";
  if (account.status === "suspended") return "Suspended on GitHub";
  const repos =
    account.repoCount === null
      ? account.repoSelection === "all"
        ? "All repos"
        : "Repos"
      : `${account.repoCount} ${account.repoCount === 1 ? "repo" : "repos"}`;

  return `${repos} · since ${account.since.slice(0, 10)}`;
}

/**
 * One GitHub card for the Connectors tab: a one-line summary (checked in the background when the
 * tab opens), with accounts, organizations and the public profile behind a single disclosure.
 * Connecting happens on GitHub; nothing secret is ever typed or shown here.
 */
export function GithubConnection({
  fetchImpl,
  accountId = null,
  profileHandle = null,
  profile,
}: GithubConnectionProps) {
  const doFetch = fetchImpl ?? fetch;
  const detailsId = `${useId()}-details`;
  const reduceMotion = useReducedMotion();
  const { status, error: statusError, setStatus, refresh } = useGithubStatus(accountId, doFetch);

  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState<number | "all" | null>(null);
  const [message, setMessage] = useState<{ text: string; error?: boolean } | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Back from GitHub: show the result, re-check now, and drop the query so a reload is quiet.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const result = params.get("github");

    if (!result) return;
    setMessage(RESULT_COPY[result] ?? RESULT_COPY.error);
    void refresh();
    params.delete("github");
    const query = params.toString();

    window.history.replaceState(
      window.history.state,
      "",
      `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`
    );
    // Runs once per mount: the redirect is a full page load.
  }, []);

  // Only a real switch between accounts clears the result. Mount, a Strict Mode re-run and the
  // signed-in account first resolving (null → id) must not erase what GitHub just reported.
  const accountRef = useRef(accountId);

  useEffect(() => {
    const previous = accountRef.current;

    accountRef.current = accountId;
    if (previous !== null && previous !== accountId) {
      setMessage(null);
      setBusy(null);
    }

    return () => abortRef.current?.abort();
  }, [accountId]);

  const disconnect = useCallback(
    async (installationId?: number) => {
      abortRef.current?.abort();
      const controller = new AbortController();

      abortRef.current = controller;
      setBusy(installationId ?? "all");
      setMessage(null);

      try {
        const res = await doFetch(GITHUB_DISCONNECT_ENDPOINT, {
          method: "POST",
          cache: "no-store",
          signal: controller.signal,
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify(installationId ? { installationId } : {}),
        });
        const payload = (await res.json().catch(() => null)) as {
          ok?: boolean;
          revoked?: boolean;
          legacy?: boolean;
        } | null;

        if (!res.ok || !payload?.ok) throw new Error("disconnect");
        const next = parseGithubStatus(payload);

        if (next) void setStatus(next);
        setMessage({
          text: installationId
            ? "Disconnected. It stays installed on GitHub; Connect relinks it."
            : payload.legacy
              ? "Disconnected. Revoke the old token on GitHub too."
              : payload.revoked
                ? "Disconnected and revoked on GitHub. Installations stay on GitHub."
                : "Disconnected. GitHub didn’t confirm the revoke; revoke Organic in GitHub settings.",
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setMessage({ text: "Couldn’t disconnect. Try again.", error: true });
      } finally {
        if (abortRef.current === controller) setBusy(null);
      }
    },
    [doFetch, setStatus]
  );

  const state: SummaryState = status ? status.state : statusError ? "unknown" : "checking";
  const accounts = status?.accounts ?? [];
  const active = accounts.filter((account) => account.status === "active");
  const linked = state === "connected" || state === "unavailable";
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

  let action: ReactNode = null;

  if (state === "disconnected") {
    action = (
      <a className={PRIMARY_BUTTON} href={GITHUB_CONNECT_HREF}>
        <Link2 aria-hidden="true" className="size-3.5" />
        Connect GitHub
      </a>
    );
  } else if (state === "reconnect") {
    action = (
      <a className={PRIMARY_BUTTON} href={GITHUB_CONNECT_HREF}>
        <Link2 aria-hidden="true" className="size-3.5" />
        Reconnect
      </a>
    );
  } else if (state === "connected" && active.length === 0) {
    action = (
      <a className={PRIMARY_BUTTON} href={GITHUB_ADD_ORG_HREF}>
        <Plus aria-hidden="true" className="size-3.5" />
        Choose repos
      </a>
    );
  } else if (state === "connected" && active.length === 1) {
    action = (
      <a className={QUIET_LINK} href={active[0].manageUrl} rel="noreferrer" target="_blank">
        Manage repos <ExternalLink aria-hidden="true" className="size-3" />
      </a>
    );
  }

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
                {summaryText(state, status, profileHandle)}
              </motion.span>
            </AnimatePresence>
          </div>
        </div>
        {action}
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

      {message && (
        <div
          className={cn(
            "flex items-start gap-inline-sm text-xs",
            message.error ? "text-destructive" : "text-muted-foreground"
          )}
          role={message.error ? "alert" : "status"}
        >
          <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          <p>{message.text}</p>
        </div>
      )}

      {expanded && (
        <div className="space-y-stack-md border-t border-border/60 pt-inset-md" id={detailsId}>
          <div className="space-y-stack-sm">
            <p className="text-xs font-medium text-foreground">Agent access · read-only</p>

            {state === "checking" && <div aria-hidden="true" className="min-h-11" />}

            {state === "unknown" && (
              <p className="text-xs text-muted-foreground">
                Couldn’t check GitHub. You can still disconnect.
              </p>
            )}

            {state === "unconfigured" && (
              <p className="text-xs text-muted-foreground">
                An admin registers this deployment’s GitHub App first.
              </p>
            )}

            {state === "reconnect" && (
              <p className="text-xs text-muted-foreground">
                {status?.legacy
                  ? "Token connections are retired. Reconnect with GitHub; the saved token is deleted then, or after 14 days."
                  : "GitHub needs you to sign in again. Your repo choices are kept."}
              </p>
            )}

            {(accounts.length > 0 || status?.pendingOrgRequest) && (
              <ul aria-label="Connected GitHub accounts" className="divide-y divide-border/60">
                {accounts.map((account) => (
                  <li
                    key={account.installationId}
                    className="flex min-h-11 flex-wrap items-center justify-between gap-inline-sm"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono text-xs text-foreground">@{account.login}</p>
                      <p className="text-xs text-muted-foreground">{accountMeta(account)}</p>
                    </div>
                    <div className="flex items-center gap-inline-xs">
                      {account.status !== "removed" && (
                        <a
                          aria-label={`Change repos for @${account.login} on GitHub`}
                          className={QUIET_LINK}
                          href={account.manageUrl}
                          rel="noreferrer"
                          target="_blank"
                        >
                          Change repos <ExternalLink aria-hidden="true" className="size-3" />
                        </a>
                      )}
                      <button
                        aria-label={`Disconnect @${account.login}`}
                        className={QUIET_LINK}
                        disabled={busy !== null}
                        type="button"
                        onClick={() => void disconnect(account.installationId)}
                      >
                        {busy === account.installationId
                          ? "Disconnecting…"
                          : account.status === "removed"
                            ? "Dismiss"
                            : "Disconnect"}
                      </button>
                    </div>
                  </li>
                ))}
                {status?.pendingOrgRequest && (
                  <li className="flex min-h-11 items-center justify-between gap-inline-sm">
                    <p className="text-xs text-foreground">Organization</p>
                    <p className="text-xs text-muted-foreground">Waiting for approval</p>
                  </li>
                )}
              </ul>
            )}

            {(linked || state === "reconnect" || state === "unknown") && (
              <div className="flex flex-wrap items-center gap-inline-sm">
                {linked && (
                  <a className={SECONDARY_BUTTON} href={GITHUB_ADD_ORG_HREF}>
                    <Plus aria-hidden="true" className="size-3.5" />
                    Add organization
                  </a>
                )}
                <button
                  className={SECONDARY_BUTTON}
                  disabled={busy !== null}
                  type="button"
                  onClick={() => void disconnect()}
                >
                  <Unplug aria-hidden="true" className="size-3.5" />
                  {busy === "all"
                    ? "Disconnecting…"
                    : accounts.length > 1
                      ? "Disconnect all"
                      : "Disconnect"}
                </button>
              </div>
            )}

            <SettingsHelp title="Access and privacy">
              <p>
                Read-only: contents, metadata, pull requests, checks and commit statuses. Organic
                can’t push, comment or merge.
              </p>
              <p>Only the repos you choose on GitHub. Change them there any time.</p>
              <p>
                Each read uses a token that lasts under an hour and covers one repo, checked against
                your own access. Your GitHub sign-in is encrypted on the server and never reaches
                the browser or the model.
              </p>
              <p>
                Disconnect revokes Organic’s sign-in on GitHub. Installations stay on GitHub; remove
                them in{" "}
                <a
                  className="rounded-sm text-foreground organic-focus hover:opacity-90"
                  href={AUTHORIZATIONS_URL}
                  rel="noreferrer"
                  target="_blank"
                >
                  GitHub settings
                </a>
                .
              </p>
              {status?.legacy && (
                <p>
                  Revoke the old token in{" "}
                  <a
                    className="rounded-sm text-foreground organic-focus hover:opacity-90"
                    href={PAT_MANAGE_URL}
                    rel="noreferrer"
                    target="_blank"
                  >
                    personal access tokens
                  </a>
                  .
                </p>
              )}
            </SettingsHelp>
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

export default GithubConnection;
