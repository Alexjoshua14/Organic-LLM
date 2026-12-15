"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CheckCircle2, ExternalLink, Globe, Link2, Info, RefreshCw, Unplug } from "lucide-react";

import { DOSSIER_FIELDS, DossierFieldEditor } from "./DossierFieldEditor";
import { GithubMcpConnection } from "./GithubMcpConnection";

import { SettingsHelp } from "@/components/settings/settings-help";
import { Switch } from "@/components/design-system/switch";
import { caption } from "@/components/design-system/primitives";
import {
  defaultUserConnectorsProfile,
  normalizeGithubProfileUrl,
  normalizeGithubUsername,
  normalizeUserConnectorsProfile,
  UserConnectorsProfileSchema,
  type GithubConnectorSnapshot,
  type UserConnectorsProfile,
} from "@/lib/schemas/user-connectors";
import {
  DEFAULT_ERGON_MCP_URL,
  ErgonConnectionPublicSchema,
  toPublicErgonConnection,
  type ErgonConnectionPublic,
} from "@/lib/schemas/ergon-connection";
import { getUserConnectors, setUserConnectors } from "@/lib/user-settings";

export type ConnectorsSettingsTabProps = {
  initialProfile?: Partial<UserConnectorsProfile>;
  onSave?: (profile: UserConnectorsProfile) => void;
  fetchImpl?: typeof fetch;
  /** Clears in-progress GitHub MCP token state when the signed-in account changes. */
  accountId?: string | null;
};

export function ConnectorsSettingsTab({
  initialProfile,
  onSave,
  fetchImpl,
  accountId = null,
}: ConnectorsSettingsTabProps = {}) {
  const [formState, setFormState] = useState<UserConnectorsProfile>(() =>
    normalizeUserConnectorsProfile(initialProfile, getUserConnectors())
  );
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [syncingGithub, setSyncingGithub] = useState(false);
  const [githubError, setGithubError] = useState<string | null>(null);
  const [githubSnapshot, setGithubSnapshot] = useState<GithubConnectorSnapshot | null>(
    () => formState.cachedGithubSnapshot ?? null
  );

  const [ergonStatus, setErgonStatus] = useState<ErgonConnectionPublic>(
    () => formState.ergonConnection ?? toPublicErgonConnection(null)
  );
  const [ergonBusy, setErgonBusy] = useState(false);
  const [ergonError, setErgonError] = useState<{
    message: string;
    unavailable?: boolean;
  } | null>(null);

  const doFetch = useMemo(() => fetchImpl ?? fetch, [fetchImpl]);

  useEffect(() => {
    if (initialProfile) return;
    const local = getUserConnectors();

    setFormState(local);
    if (local.cachedGithubSnapshot) {
      setGithubSnapshot(local.cachedGithubSnapshot);
    }

    let cancelled = false;

    async function hydrateFromServer() {
      try {
        const res = await doFetch("/api/profile/connectors");

        if (!res.ok) return;
        const payload = (await res.json().catch(() => ({}))) as { data?: unknown };
        const parsed = UserConnectorsProfileSchema.safeParse(payload.data);

        if (!cancelled && parsed.success) {
          const remote = parsed.data;
          const local = getUserConnectors();
          const hasRemoteContent = Boolean(
            remote.githubUsername ||
              remote.githubUrl ||
              remote.linkedinUrl ||
              remote.websiteUrl ||
              remote.educationAndTranscripts ||
              remote.careerHistory ||
              remote.resumeText ||
              remote.workingPreferences
          );
          const localStamp = Date.parse(local.updatedAt ?? "") || 0;
          const remoteStamp = Date.parse(remote.updatedAt ?? "") || 0;

          if (hasRemoteContent && remoteStamp >= localStamp) {
            const merged = setUserConnectors(remote);

            setFormState(merged);
            if (merged.cachedGithubSnapshot) {
              setGithubSnapshot(merged.cachedGithubSnapshot);
            }
            if (merged.ergonConnection) {
              setErgonStatus(merged.ergonConnection);
            }
          }
        }
      } catch {
        // Offline or unauthenticated: local settings remain authoritative.
      }

      try {
        const ergonRes = await doFetch("/api/profile/connectors/ergon");

        if (!ergonRes.ok || cancelled) return;
        const ergonPayload = (await ergonRes.json().catch(() => ({}))) as { data?: unknown };
        const ergonParsed = ErgonConnectionPublicSchema.safeParse(ergonPayload.data);

        if (!cancelled && ergonParsed.success) {
          const status = ergonParsed.data;

          setErgonStatus(status);
          setFormState((prev) =>
            setUserConnectors({
              ...prev,
              ergonConnection: status.connected ? status : null,
            })
          );
        }
      } catch {
        // Ergon status is optional when offline.
      }
    }

    void hydrateFromServer();

    return () => {
      cancelled = true;
    };
  }, [doFetch, initialProfile]);

  const normalizedGithubHandle = useMemo(
    () =>
      normalizeGithubUsername(formState.githubUrl) ||
      normalizeGithubUsername(formState.githubUsername),
    [formState.githubUrl, formState.githubUsername]
  );

  const updateField = useCallback(
    <K extends keyof UserConnectorsProfile>(key: K, value: UserConnectorsProfile[K]) => {
      setFormState((prev) => {
        const next = { ...prev, [key]: value };

        if (key === "githubUrl" && typeof value === "string") {
          const handle = normalizeGithubUsername(value);

          next.githubUsername = handle;
        } else if (key === "githubUsername" && typeof value === "string") {
          const handle = normalizeGithubUsername(value);

          next.githubUsername = handle;
          if (handle) {
            next.githubUrl = normalizeGithubProfileUrl(handle);
          }
        }

        return next;
      });
      setIsDirty(true);
      setSaveMessage(null);
      setSaveError(null);
    },
    []
  );

  const handleSave = useCallback(
    async (override?: Partial<UserConnectorsProfile>) => {
      setSaving(true);
      setSaveError(null);
      setSaveMessage(null);

      const candidate = normalizeUserConnectorsProfile(
        {
          ...formState,
          ...(githubSnapshot ? { cachedGithubSnapshot: githubSnapshot } : {}),
          ...(override ?? {}),
        },
        defaultUserConnectorsProfile()
      );

      const savedLocal = setUserConnectors(candidate);

      setFormState(savedLocal);
      setIsDirty(false);
      onSave?.(savedLocal);

      try {
        const res = await doFetch("/api/profile/connectors", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(savedLocal),
        });

        if (res.ok) {
          const payload = (await res.json().catch(() => ({}))) as { data?: unknown };
          const parsed = UserConnectorsProfileSchema.safeParse(payload.data);

          if (parsed.success) {
            // The server never stores or echoes the Ergon status (it is derived from the durable
            // connection), so keep the one we already show instead of resetting it on every save.
            const synced = setUserConnectors({
              ...parsed.data,
              ergonConnection: savedLocal.ergonConnection,
            });

            setFormState(synced);
          }
          setSaveMessage("Saved to private profile & synced with subagent workbench");
        } else {
          setSaveMessage("Saved locally to private profile");
        }
      } catch {
        setSaveMessage("Saved locally to private profile");
      } finally {
        setSaving(false);
      }
    },
    [doFetch, formState, githubSnapshot, onSave]
  );

  const handleConnectErgonOAuth = useCallback(async () => {
    setErgonBusy(true);
    setErgonError(null);

    try {
      const res = await doFetch("/api/profile/connectors/ergon/oauth/start", {
        headers: { Accept: "application/json" },
      });
      const payload = (await res.json().catch(() => ({}))) as {
        data?: { authorizeUrl?: string };
        error?: string;
        oauthReady?: boolean;
      };

      if (res.status === 503 || payload.oauthReady === false) {
        setErgonError({ message: "Ergon connections aren’t available yet.", unavailable: true });
        setErgonBusy(false);

        return;
      }

      if (!res.ok) {
        throw new Error("Couldn’t connect to Ergon. Please try again.");
      }

      const authorizeUrl = payload.data?.authorizeUrl;

      if (!authorizeUrl) {
        throw new Error("Couldn’t connect to Ergon. Please try again.");
      }

      window.location.assign(authorizeUrl);
    } catch {
      setErgonError({ message: "Couldn’t connect to Ergon. Please try again." });
      setErgonBusy(false);
    }
  }, [doFetch]);

  const handleDisconnectErgon = useCallback(async () => {
    setErgonBusy(true);
    setErgonError(null);

    try {
      const res = await doFetch("/api/profile/connectors/ergon", { method: "DELETE" });
      const payload = (await res.json().catch(() => ({}))) as {
        data?: unknown;
        error?: string;
      };

      if (!res.ok) {
        throw new Error(payload.error ?? "Could not disconnect Ergon.");
      }

      const parsed = ErgonConnectionPublicSchema.safeParse(payload.data);
      const next = parsed.success ? parsed.data : toPublicErgonConnection(null);

      setErgonStatus(next);
      await handleSave({ ergonConnection: next.connected ? next : null });
      setSaveMessage("Disconnected Ergon. Reconnect with OAuth to restore Mira and ticket tools.");
    } catch {
      setErgonError({ message: "Couldn’t disconnect Ergon. Please try again." });
    } finally {
      setErgonBusy(false);
    }
  }, [doFetch, handleSave]);

  const handleSyncGithub = useCallback(async () => {
    const rawTarget = formState.githubUrl.trim() || formState.githubUsername.trim();
    const username = normalizeGithubUsername(rawTarget);

    if (!username) {
      setGithubError(
        "Enter a valid GitHub username (e.g. coalescence-labs) or profile URL (https://github.com/coalescence-labs) first."
      );

      return;
    }

    setSyncingGithub(true);
    setGithubError(null);

    try {
      const res = await doFetch(
        `/api/profile/connectors/github?username=${encodeURIComponent(username)}&refresh=1`
      );
      const payload = (await res.json().catch(() => ({}))) as {
        data?: GithubConnectorSnapshot;
        error?: string;
      };

      if (!res.ok || !payload.data) {
        throw new Error(payload.error ?? `Failed to sync GitHub repos for @${username}`);
      }

      const snapshot = payload.data;

      setGithubSnapshot(snapshot);
      await handleSave({
        githubUsername: snapshot.username,
        githubUrl: snapshot.profileUrl,
        cachedGithubSnapshot: snapshot,
      });
      setSaveMessage(
        `Synced ${snapshot.repos.length} public repositories for @${snapshot.username}`
      );
    } catch (error) {
      setGithubError(
        error instanceof Error ? error.message : "Could not sync GitHub repositories."
      );
    } finally {
      setSyncingGithub(false);
    }
  }, [doFetch, formState, handleSave]);

  return (
    <div className="flex flex-col gap-stack-2xl">
      <div className="flex flex-col gap-inline-sm sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-stack-xs">
          <h2 className="text-xl font-semibold text-foreground">Connectors & Personal Dossier</h2>
          <p className={caption({ className: "max-w-xl" })}>
            Connect accounts and add background for more relevant help.
          </p>
        </div>
        <div className="flex items-center gap-inline-sm shrink-0 pt-1">
          <button
            className="inline-flex items-center gap-inline-sm rounded-lg bg-foreground px-inset-lg py-inset-sm text-xs font-medium text-background transition-opacity hover:opacity-90 disabled:opacity-50"
            disabled={saving}
            type="button"
            onClick={() => void handleSave()}
          >
            <CheckCircle2 className="size-3.5" />
            {saving ? "Saving..." : "Save Connectors & Dossier"}
          </button>
        </div>
      </div>

      {saveMessage && (
        <div
          className="flex items-center gap-inline-sm rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-inset-lg py-inset-md text-xs text-emerald-700 dark:text-emerald-300"
          role="status"
        >
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{saveMessage}</span>
        </div>
      )}

      {saveError && (
        <div
          className="rounded-lg border border-destructive/30 bg-destructive/5 px-inset-lg py-inset-md text-xs text-destructive"
          role="alert"
        >
          {saveError}
        </div>
      )}

      {isDirty && !saveMessage && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          You have unsaved connector or dossier edits. Click &ldquo;Save Connectors &amp;
          Dossier&rdquo; to persist them.
        </p>
      )}

      <div className="flex min-h-11 items-center justify-between gap-inline-md">
        <span className="text-sm font-medium text-foreground" id="connector-sharing-label">
          Let Organic use your profile in specialist tasks
        </span>
        <Switch
          aria-labelledby="connector-sharing-label"
          isSelected={formState.autoShareWithSubagents}
          onValueChange={(enabled) => {
            updateField("autoShareWithSubagents", enabled);
            void handleSave({ autoShareWithSubagents: enabled });
          }}
        />
      </div>

      {/* Connected Accounts Card */}
      <section className="rounded-xl border border-border/70 bg-background p-inset-lg space-y-stack-lg">
        <div className="space-y-stack-xs">
          <div className="flex items-center gap-inline-sm">
            <Globe className="size-4 text-foreground" />
            <h3 className="text-sm font-semibold text-foreground">
              Connected Profiles &amp; Handles
            </h3>
          </div>
          <p className="text-xs text-muted-foreground">Manage the accounts Organic can use.</p>
        </div>

        <div className="space-y-stack-lg">
          {/* Ergon — MCP OAuth (product path for Mira + ticket tools) */}
          <div className="space-y-stack-xs rounded-lg border border-border/60 bg-muted/10 p-inset-lg">
            <div className="flex flex-wrap items-center justify-between gap-inline-sm">
              <div className="flex items-center gap-inline-sm text-xs font-medium text-foreground">
                <Link2 className="size-3.5 text-muted-foreground" />
                Ergon
              </div>
              {ergonStatus.connected ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="size-3" />
                  Connected
                  {ergonStatus.authMode === "oauth" ? " · OAuth" : ""}
                </span>
              ) : (
                <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
                  Not connected
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground">
              Connect your workspace to work on tickets.
            </p>
            <SettingsHelp title="Connection details">
              <p>
                Ergon connects through OAuth. Access and refresh tokens stay on the server. Mira
                uses this connection to plan work; editing tickets requires write access.
              </p>
              <p>
                MCP endpoint:{" "}
                <code>{ergonStatus.mcpUrl ?? ergonStatus.url ?? DEFAULT_ERGON_MCP_URL}</code>
              </p>
              {ergonStatus.connected && (
                <div className="space-y-stack-xs">
                  {(ergonStatus.authMode || ergonStatus.transport) && (
                    <p>
                      {[
                        ergonStatus.authMode ? `Auth: ${ergonStatus.authMode}` : null,
                        ergonStatus.transport ? `Transport: ${ergonStatus.transport}` : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </p>
                  )}
                  {ergonStatus.scopes.length > 0 && <p>Scopes: {ergonStatus.scopes.join(", ")}</p>}
                  {ergonStatus.connectedAt && (
                    <p>Connected {new Date(ergonStatus.connectedAt).toLocaleString()}</p>
                  )}
                </div>
              )}
            </SettingsHelp>

            {ergonStatus.connected ? (
              <div className="space-y-stack-xs">
                {ergonStatus.source === "user" && (
                  <button
                    aria-label="Disconnect Ergon"
                    className="inline-flex items-center justify-center gap-inline-sm rounded-lg border border-border bg-muted/40 px-inset-md py-inset-sm text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-50"
                    disabled={ergonBusy}
                    type="button"
                    onClick={() => void handleDisconnectErgon()}
                  >
                    <Unplug className="size-3.5" />
                    {ergonBusy ? "Disconnecting…" : "Disconnect Ergon"}
                  </button>
                )}
              </div>
            ) : (
              <button
                aria-label="Connect Ergon with OAuth"
                className="inline-flex w-full items-center justify-center gap-inline-sm rounded-lg border border-border bg-foreground px-inset-md py-inset-sm text-xs font-medium text-background transition-opacity sm:w-auto hover:opacity-90 disabled:opacity-50"
                disabled={ergonBusy}
                type="button"
                onClick={() => void handleConnectErgonOAuth()}
              >
                <Link2 className={`size-3.5 ${ergonBusy ? "animate-pulse" : ""}`} />
                {ergonBusy ? "Connecting…" : "Connect Ergon"}
              </button>
            )}

            {ergonError && (
              <div
                className={`flex items-start gap-inline-sm py-inset-sm text-xs ${ergonError.unavailable ? "text-muted-foreground" : "text-destructive"}`}
                role={ergonError.unavailable ? "status" : "alert"}
              >
                <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                <p className="text-xs leading-relaxed">{ergonError.message}</p>
              </div>
            )}
          </div>

          {/* GitHub: agent access and the public profile share one card. */}
          <GithubMcpConnection
            accountId={accountId}
            fetchImpl={doFetch}
            profileHandle={normalizedGithubHandle || null}
            profile={
              <div className="space-y-stack-xs">
                <div className="flex flex-col gap-inline-sm sm:flex-row">
                  <input
                    aria-label="GitHub Profile URL or Username"
                    className="min-w-0 flex-1 rounded-lg border border-border bg-background px-inset-md py-inset-sm text-sm text-foreground placeholder:text-muted-foreground/60 outline-none organic-focus"
                    id="connector-github-url"
                    placeholder="github.com/your-handle or your-handle"
                    type="text"
                    value={formState.githubUrl}
                    onChange={(e) => updateField("githubUrl", e.target.value)}
                  />
                  <button
                    aria-label="Test / Sync GitHub Repos"
                    className="inline-flex min-h-11 items-center justify-center gap-inline-sm rounded-lg border border-border bg-muted/40 px-inset-md py-inset-sm text-xs font-medium text-foreground transition-colors organic-focus organic-lumen-interactive hover:text-foreground disabled:opacity-50"
                    disabled={syncingGithub}
                    type="button"
                    onClick={() => void handleSyncGithub()}
                  >
                    <RefreshCw
                      aria-hidden="true"
                      className={`size-3.5 ${syncingGithub ? "animate-spin motion-reduce:animate-none" : ""}`}
                    />
                    {syncingGithub ? "Syncing…" : "Sync"}
                  </button>
                </div>

                {githubError && (
                  <p className="text-xs text-destructive" role="alert">
                    {githubError}
                  </p>
                )}

                {githubSnapshot && (
                  <p className="flex flex-wrap items-center gap-inline-sm text-xs text-muted-foreground">
                    <span>
                      {githubSnapshot.repos.length} public{" "}
                      {githubSnapshot.repos.length === 1 ? "repo" : "repos"} from{" "}
                      <span className="font-mono">@{githubSnapshot.username}</span>
                    </span>
                    <a
                      className="inline-flex items-center gap-inline-xs rounded-lg organic-focus hover:text-foreground"
                      href={githubSnapshot.profileUrl}
                      rel="noreferrer"
                      target="_blank"
                    >
                      View on GitHub
                      <ExternalLink aria-hidden="true" className="size-3" />
                    </a>
                  </p>
                )}
              </div>
            }
          />

          {/* LinkedIn & Website */}
          <div className="grid gap-inline-lg sm:grid-cols-2">
            <div className="space-y-stack-xs">
              <label
                className="text-xs font-medium text-foreground"
                htmlFor="connector-linkedin-url"
              >
                LinkedIn URL
              </label>
              <input
                className="w-full rounded-lg border border-border bg-background px-inset-md py-inset-sm text-sm text-foreground placeholder:text-muted-foreground/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                id="connector-linkedin-url"
                placeholder="https://www.linkedin.com/in/your-handle"
                type="url"
                value={formState.linkedinUrl}
                onChange={(e) => updateField("linkedinUrl", e.target.value)}
              />
            </div>

            <div className="space-y-stack-xs">
              <label
                className="text-xs font-medium text-foreground"
                htmlFor="connector-website-url"
              >
                Personal Website / Portfolio URL
              </label>
              <input
                className="w-full rounded-lg border border-border bg-background px-inset-md py-inset-sm text-sm text-foreground placeholder:text-muted-foreground/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
                id="connector-website-url"
                placeholder="https://yourdomain.com"
                type="url"
                value={formState.websiteUrl}
                onChange={(e) => updateField("websiteUrl", e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-stack-xs">
            <label className="text-xs font-medium text-foreground" htmlFor="connector-x-handle">
              X / Additional Handle or Links
            </label>
            <input
              className="w-full rounded-lg border border-border bg-background px-inset-md py-inset-sm text-sm text-foreground placeholder:text-muted-foreground/60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
              id="connector-x-handle"
              placeholder="@handle or additional profile links"
              type="text"
              value={formState.xHandle}
              onChange={(e) => updateField("xHandle", e.target.value)}
            />
          </div>
        </div>
      </section>

      {/* Personal Dossier Cards */}
      <section className="rounded-xl border border-border/70 bg-background p-inset-lg space-y-stack-2xl">
        <div className="space-y-stack-xs">
          <h3 className="text-sm font-semibold text-foreground">Personal Dossier</h3>
          <p className="text-xs text-muted-foreground">
            Ask AI to draft a section, then paste its full reply below.
          </p>
        </div>

        <div className="grid gap-stack-2xl lg:grid-cols-2">
          {DOSSIER_FIELDS.map(({ field }) => (
            <DossierFieldEditor
              key={field}
              field={field}
              value={formState[field]}
              onValueChange={(value) => updateField(field, value)}
            />
          ))}
        </div>
      </section>
    </div>
  );
}

export default ConnectorsSettingsTab;
