"use client";

import { useRef, useState } from "react";

import { Button } from "@/components/third-party/ui/button";

const FIELD =
  "w-full rounded-lg border border-border bg-background px-inset-md py-inset-sm text-sm text-foreground outline-none organic-focus";

/**
 * One click registers this host's GitHub App through GitHub's App Manifest flow. GitHub creates
 * the App with the read-only permissions and URLs in the manifest, then returns here once with
 * the credentials.
 */
export function RegisterGithubApp({
  configured,
  defaultName,
  envVars,
  missing,
  urls,
  secure,
}: {
  configured: boolean;
  defaultName: string;
  envVars: string[];
  missing: string[];
  /** What the manifest registers, shown before the click so a wrong host is caught first. */
  urls: { callback: string; webhook: string };
  secure: boolean;
}) {
  const [name, setName] = useState(defaultName);
  const [organization, setOrganization] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const pending = useRef(false);

  const register = async () => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch("/api/admin/github-app/manifest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: name.trim(), organization: organization.trim() }),
      });
      const result = (await response.json().catch(() => ({}))) as {
        action?: string;
        manifest?: unknown;
        error?: string;
      };

      if (!response.ok || !result.action || !result.manifest) {
        throw new Error(result.error ?? "Couldn’t start registration.");
      }
      // GitHub's manifest flow takes a top-level form POST.
      const form = document.createElement("form");
      const field = document.createElement("input");

      form.method = "post";
      form.action = result.action;
      field.type = "hidden";
      field.name = "manifest";
      field.value = JSON.stringify(result.manifest);
      form.append(field);
      document.body.append(form);
      form.submit();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Couldn’t start registration.");
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-stack-lg">
      <div className="flex flex-col gap-stack-xs">
        <h2 className="text-lg font-medium">GitHub App</h2>
        <p className="text-sm text-muted-foreground">
          {configured
            ? "This host has a GitHub App. Register another only to replace it."
            : "Register this host’s App: read-only Contents, Metadata, Pull requests, Checks and Commit statuses, with this host’s callback and webhook. Run it once on the dev host and once on production."}
        </p>
        {!configured && missing.length > 0 ? (
          <p className="text-xs text-muted-foreground">Missing: {missing.join(", ")}</p>
        ) : null}
      </div>
      <dl className="flex flex-col gap-stack-xs text-xs">
        <div className="flex flex-wrap gap-inline-sm">
          <dt className="text-muted-foreground">Callback and Setup URL</dt>
          <dd className="break-all font-mono text-foreground">{urls.callback}</dd>
        </div>
        <div className="flex flex-wrap gap-inline-sm">
          <dt className="text-muted-foreground">Webhook URL</dt>
          <dd className="break-all font-mono text-foreground">{urls.webhook}</dd>
        </div>
      </dl>
      {secure ? null : (
        <p className="text-sm text-destructive" role="alert">
          These aren’t https. Set NEXT_PUBLIC_APP_URL to this host’s public https address first, or
          GitHub will call back to the wrong place.
        </p>
      )}
      <form
        className="flex flex-col gap-stack-md"
        onSubmit={(event) => {
          event.preventDefault();
          void register();
        }}
      >
        <div className="flex flex-wrap items-end gap-inline-md">
          <label className="flex min-w-0 flex-1 flex-col gap-stack-xs text-xs text-muted-foreground">
            <span>App name (unique on GitHub)</span>
            <input
              autoComplete="off"
              className={FIELD}
              maxLength={34}
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          <label className="flex min-w-0 flex-1 flex-col gap-stack-xs text-xs text-muted-foreground">
            <span>Owner organization (optional)</span>
            <input
              autoComplete="off"
              className={FIELD}
              maxLength={39}
              placeholder="Your personal account"
              value={organization}
              onChange={(event) => setOrganization(event.target.value)}
            />
          </label>
        </div>
        <div>
          <Button disabled={busy} type="submit">
            {busy ? "Opening GitHub…" : "Create GitHub App"}
          </Button>
        </div>
      </form>
      {message ? (
        <p className="text-sm text-destructive" role="alert">
          {message}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        GitHub returns here with {envVars.join(", ")} to copy into this host’s environment. They are
        shown once and never stored by Organic.
      </p>
    </div>
  );
}
