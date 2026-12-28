"use client";

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronDown, ExternalLink, GitBranch, Info, Link2, Plus, Unplug } from "lucide-react";

import {
  GITHUB_CONNECT_ENDPOINT,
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
/** Organic's sign-in on GitHub, and the App's installations: two different pages. */
const AUTHORIZATIONS_URL = "https://github.com/settings/apps/authorizations";
const INSTALLATIONS_URL = "https://github.com/settings/installations";

const SECONDARY_BUTTON =
  "inline-flex min-h-11 items-center justify-center gap-inline-sm rounded-lg border border-border bg-muted/40 px-inset-md py-inset-sm text-xs font-medium text-foreground transition-colors organic-focus organic-lumen-interactive hover:text-foreground disabled:opacity-50";
const PRIMARY_BUTTON =
  "inline-flex min-h-11 shrink-0 items-center justify-center gap-inline-sm rounded-lg border border-border bg-foreground px-inset-md py-inset-sm text-xs font-medium text-background transition-opacity organic-focus organic-lumen-interactive hover:opacity-90 disabled:opacity-50";
const QUIET_LINK =
  "inline-flex min-h-11 shrink-0 items-center gap-inline-xs rounded-lg px-inset-sm text-xs text-muted-foreground organic-focus hover:text-foreground";

export type GithubConnectionProps = {
  /** Same-origin fetch override for tests. */
  fetchImpl?: typeof fetch;
  /** Leaves for GitHub. Overridden in tests. */
  navigate?: (url: string) => void;
  /** Scopes the cached status when the signed-in account changes. */
  accountId?: string | null;
  /** Public profile handle, shown in the summary when GitHub isn't connected. */
  profileHandle?: string | null;
  /** Public profile controls, shown behind the same disclosure. */
  profile?: ReactNode;
};

type Message = { text: string; error?: boolean; link?: { href: string; label: string } };

const inlineLink = "rounded-sm text-foreground organic-focus hover:opacity-90";

/** `?github=` results from the callback. */
const RESULT_COPY: Record<string, Message> = {
  connected: { text: "GitHub connected." },
  pending: { text: "Requested. It appears here once an organization owner approves." },
  returned: { text: "Back from GitHub. If it isn’t connected here yet, choose Connect GitHub." },
  superseded: { text: "You disconnected GitHub while signing in, so nothing was connected." },
  denied: { text: "Cancelled on GitHub. Nothing changed." },
  "rate-limited": { text: "Too many attempts. Try again shortly.", error: true },
  unconfigured: { text: "GitHub isn’t available on this deployment yet.", error: true },
  error: { text: "Couldn’t connect GitHub. Try again.", error: true },
};

/** What GitHub confirmed after Disconnect all. */
const REVOCATION_COPY: Record<string, Message> = {
  revoked: { text: "Disconnected and revoked on GitHub. Installations stay on GitHub." },
  shared: {
    text: "Disconnected. GitHub still lists Organic, because another Organic account uses the same GitHub account.",
  },
  legacy: {
    text: "Disconnected. Revoke the old token on GitHub too:",
    link: { href: PAT_MANAGE_URL, label: "personal access tokens" },
  },
  unconfirmed: {
    text: "Disconnected here, but GitHub didn’t confirm it. Revoke Organic on GitHub:",
    link: { href: AUTHORIZATIONS_URL, label: "authorized apps" },
  },
  none: { text: "Disconnected." },
};

const START_ERROR_COPY: Record<string, string> = {
  rate_limited: RESULT_COPY["rate-limited"].text,
  unconfigured: RESULT_COPY.unconfigured.text,
  reconnect: "GitHub needs you to sign in again before this account can be reconnected.",
  superseded: "An account was disconnected meanwhile, so nothing was reconnected.",
  not_installed: "Organic is no longer installed there. Use Add organization to install it again.",
};

function openGithub(url: string) {
  window.location.assign(url);
}

type SummaryState = "checking" | "unknown" | GithubStatus["state"];

function repoLabel(accounts: GithubAccountStatus[]): string {
  const active = accounts.filter((account) => account.status === "active");

  if (!active.length) {
    return accounts.some((account) => account.status === "suspended")
      ? "Suspended on GitHub"
      : "No repos yet";
  }
  const unknown = active.filter((account) => account.repoCount === null);

  // A total that leaves out an account would be wrong, so none is given.
  if (unknown.length) {
    return unknown.some((account) => account.repoSelection === "all") ? "All repos" : "Repos chosen";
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
  // GitHub looks the same to us when access is lost, for example to an expired SSO session.
  if (account.status === "removed") return "Removed on GitHub, or you no longer have access";
  if (account.status === "unlinked") return "Disconnected in Organic";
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
  navigate = openGithub,
  accountId = null,
  profileHandle = null,
  profile,
}: GithubConnectionProps) {
  const doFetch = fetchImpl ?? fetch;
  const detailsId = `${useId()}-details`;
  const reduceMotion = useReducedMotion();
  const { status, error: statusError, setStatus, refresh } = useGithubStatus(accountId, doFetch);

  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState<number | "all" | "connect" | "add-org" | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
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

  /** Connect and Add organization leave for GitHub; relink finishes here. */
  const start = useCallback(
    async (intent: "connect" | "add-org" | "relink", installationId?: number) => {
      abortRef.current?.abort();
      const controller = new AbortController();

      abortRef.current = controller;
      setBusy(intent === "relink" ? (installationId ?? null) : intent);
      setMessage(null);
      let leaving = false;

      try {
        const res = await doFetch(GITHUB_CONNECT_ENDPOINT, {
          method: "POST",
          cache: "no-store",
          signal: controller.signal,
          headers: { Accept: "application/json", "Content-Type": "application/json" },
          body: JSON.stringify({ intent, ...(installationId ? { installationId } : {}) }),
        });
        const payload = (await res.json().catch(() => null)) as {
          ok?: boolean;
          url?: string;
          code?: string;
        } | null;

        if (controller.signal.aborted) return;
        if (!res.ok || !payload?.ok) {
          setMessage({
            text: START_ERROR_COPY[payload?.code ?? ""] ?? RESULT_COPY.error.text,
            error: true,
          });
          // The row that was clicked may be out of date.
          if (intent === "relink") void refresh();

          return;
        }
        if (intent === "relink") {
          const next = parseGithubStatus(payload);

          void (next ? setStatus(next) : refresh());
          setMessage({ text: "Reconnected." });

          return;
        }
        if (!payload.url?.startsWith("https://github.com/")) throw new Error("connect");
        leaving = true;
        navigate(payload.url);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setMessage(RESULT_COPY.error);
      } finally {
        // Stay busy while the browser leaves for GitHub.
        if (abortRef.current === controller && !leaving) setBusy(null);
      }
    },
    [doFetch, navigate, refresh, setStatus]
  );

  // Coming back with the browser's Back button restores this page as it was: busy.
  useEffect(() => {
    const restored = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(null);
    };

    window.addEventListener("pageshow", restored);

    return () => window.removeEventListener("pageshow", restored);
  }, []);

  const disconnect = useCallback(
    async (account?: GithubAccountStatus) => {
      const installationId = account?.installationId;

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
          revocation?: string;
          code?: string;
        } | null;

        if (payload?.code === "not_found") {
          void refresh();
          setMessage({ text: "That account changed on GitHub, so the list was checked again." });

          return;
        }

        if (!res.ok || !payload?.ok) throw new Error("disconnect");
        const next = parseGithubStatus(payload);

        void (next ? setStatus(next) : refresh());
        setMessage(
          !account
            ? (REVOCATION_COPY[payload.revocation ?? ""] ?? REVOCATION_COPY.unconfirmed)
            : account.status === "removed"
              ? { text: "Dismissed. If it comes back, it stays disconnected until you reconnect it." }
              : { text: "Disconnected. It stays installed on GitHub, and you can reconnect it here." }
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setMessage({ text: "Couldn’t disconnect. Try again.", error: true });
      } finally {
        if (abortRef.current === controller) setBusy(null);
      }
    },
    [doFetch, refresh, setStatus]
  );

  const state: SummaryState = status ? status.state : statusError ? "unknown" : "checking";
  const accounts = status?.accounts ?? [];
  const active = accounts.filter((account) => account.status === "active");
  const suspended = accounts.find((account) => account.status === "suspended");
  const linked = state === "connected" || state === "unavailable";
  // Without an App nothing new can connect, but an older connection can still be deleted.
  const leftover = state === "unconfigured" && Boolean(status?.login || accounts.length);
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
      <button
        className={PRIMARY_BUTTON}
        disabled={busy !== null}
        type="button"
        onClick={() => void start("connect")}
      >
        <Link2 aria-hidden="true" className="size-3.5" />
        {busy === "connect" ? "Opening GitHub…" : "Connect GitHub"}
      </button>
    );
  } else if (state === "reconnect") {
    action = (
      <button
        className={PRIMARY_BUTTON}
        disabled={busy !== null}
        type="button"
        onClick={() => void start("connect")}
      >
        <Link2 aria-hidden="true" className="size-3.5" />
        {busy === "connect" ? "Opening GitHub…" : "Reconnect"}
      </button>
    );
  } else if (state === "connected" && active.length === 0 && suspended) {
    action = (
      <a className={QUIET_LINK} href={suspended.manageUrl} rel="noreferrer" target="_blank">
        Manage on GitHub <ExternalLink aria-hidden="true" className="size-3" />
      </a>
    );
  } else if (
    state === "connected" &&
    active.length === 0 &&
    !accounts.some((account) => account.status === "unlinked")
  ) {
    action = (
      <button
        className={PRIMARY_BUTTON}
        disabled={busy !== null}
        type="button"
        onClick={() => void start("add-org")}
      >
        <Plus aria-hidden="true" className="size-3.5" />
        {busy === "add-org" ? "Opening GitHub…" : "Choose repos"}
      </button>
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
          <p className="text-xs">
            {message.text}
            {message.link && (
              <>
                {" "}
                <a
                  className={inlineLink}
                  href={message.link.href}
                  rel="noreferrer"
                  target="_blank"
                >
                  {message.link.label}
                </a>
                .
              </>
            )}
          </p>
        </div>
      )}

      {state === "disconnected" && (
        <p className="text-xs text-muted-foreground">
          Read-only. What Organic reads, including private code, goes to the AI models that answer
          you.
        </p>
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
                  ? "Token connections are retired. Reconnect with GitHub to replace the saved token. Organic stops using it after 14 days."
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
                      {(account.status === "active" || account.status === "suspended") && (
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
                      {account.status === "unlinked" ? (
                        <button
                          aria-label={`Reconnect @${account.login}`}
                          className={QUIET_LINK}
                          disabled={busy !== null}
                          type="button"
                          onClick={() => void start("relink", account.installationId)}
                        >
                          {busy === account.installationId ? "Reconnecting…" : "Reconnect"}
                        </button>
                      ) : (
                        <button
                          aria-label={`${account.status === "removed" ? "Dismiss" : "Disconnect"} @${account.login}`}
                          className={QUIET_LINK}
                          disabled={busy !== null}
                          type="button"
                          onClick={() => void disconnect(account)}
                        >
                          {account.status === "removed"
                            ? "Dismiss"
                            : busy === account.installationId
                              ? "Disconnecting…"
                              : "Disconnect"}
                        </button>
                      )}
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

            {(linked || leftover || state === "reconnect" || state === "unknown") && (
              <div className="flex flex-wrap items-center gap-inline-sm">
                {linked && (
                  <button
                    className={SECONDARY_BUTTON}
                    disabled={busy !== null}
                    type="button"
                    onClick={() => void start("add-org")}
                  >
                    <Plus aria-hidden="true" className="size-3.5" />
                    {busy === "add-org" ? "Opening GitHub…" : "Add organization"}
                  </button>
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
                      : "Disconnect GitHub"}
                </button>
              </div>
            )}

            <SettingsHelp title="Access and privacy">
              <p>
                Read-only: contents, metadata, pull requests, checks and commit statuses. Organic
                can’t push, comment or merge.
              </p>
              <p>
                Connecting links every account and organization you can see where Organic is
                installed, including ones an organization owner set up. Organic reads only the repos
                allowed there. Disconnect any you don’t want, and they stay disconnected until you
                reconnect them.
              </p>
              <p>
                When you ask about a repo, what Organic reads, including private code, is sent to
                the AI models that answer you.
              </p>
              <p>
                Each read uses a token that lasts under an hour and covers one repo, checked against
                your own access. Your GitHub sign-in is encrypted on the server and never reaches
                the browser or the model.
              </p>
              <p>
                Disconnecting one account only stops Organic using it. Disconnecting everything also
                ends Organic’s sign-in on GitHub. Organic stays installed there until you remove it
                in{" "}
                <a
                  className={inlineLink}
                  href={INSTALLATIONS_URL}
                  rel="noreferrer"
                  target="_blank"
                >
                  GitHub’s installed apps
                </a>
                .
              </p>
              {status?.legacy && (
                <p>
                  Revoke the old token in{" "}
                  <a
                    className={inlineLink}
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
