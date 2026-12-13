"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/third-party/ui/dialog";
import { useIsAdmin } from "@/hooks/use-is-admin";
import { APP_VERSION_LABEL } from "@/lib/app-version";
import {
  card,
  layout,
  sectionLabel,
  takeaway,
  title as titleToken,
} from "@/lib/rabbit-holes/designTokens";
import { cn } from "@/lib/utils";

type AdminReleasePr = {
  number: number;
  title: string;
  sha: string;
  description: string | null;
  path: string | null;
  prUrl: string;
};

type AdminReleasePayload = {
  version: string;
  versionLabel: string;
  sha: string | null;
  isPreview: boolean;
  manifestAvailable: boolean;
  deployedAt: string | null;
  prs: AdminReleasePr[];
};

type ReleaseDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

function formatDeployedAt(iso: string | null): string | null {
  if (!iso) return null;

  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(iso));
  } catch {
    return null;
  }
}

function tryPathLabel(path: string): string {
  const bare = path.split("?")[0] ?? path;
  const segments = bare.split("/").filter(Boolean);
  const leaf = segments[segments.length - 1] ?? bare;

  return leaf.replace(/[-_]/g, " ");
}

export function ReleaseDialog({ open, onOpenChange }: ReleaseDialogProps) {
  const isAdmin = useIsAdmin();
  const [payload, setPayload] = useState<AdminReleasePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || isAdmin !== true) {
      return;
    }

    const ac = new AbortController();

    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const res = await fetch("/api/admin/release", {
          credentials: "include",
          signal: ac.signal,
          headers: { Accept: "application/json" },
        });

        if (res.status === 403) {
          setError("This release brief is only available to admins.");
          setPayload(null);
          setLoading(false);

          return;
        }

        if (!res.ok) {
          setError("Could not load the running preview brief.");
          setPayload(null);
          setLoading(false);

          return;
        }

        const data = (await res.json()) as AdminReleasePayload;

        setPayload(data);
        setLoading(false);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError("Could not load the running preview brief.");
        setPayload(null);
        setLoading(false);
      }
    })();

    return () => ac.abort();
  }, [open, isAdmin]);

  const versionLabel = payload?.versionLabel ?? APP_VERSION_LABEL;
  const deployedLabel = formatDeployedAt(payload?.deployedAt ?? null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          "flex max-h-dvh w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-xl",
          "organic-focus-scope"
        )}
        closeClassName="organic-focus organic-lumen-interactive right-inset-sm top-inset-sm opacity-80 hover:opacity-100"
      >
        <DialogHeader className="shrink-0 space-y-stack-sm border-b border-border px-inset-lg py-inset-md pr-inset-2xl text-left">
          <p className={sectionLabel}>Running preview</p>
          <DialogTitle className={cn(titleToken.base, "text-2xl leading-snug")}>
            What this build is carrying
          </DialogTitle>
          <DialogDescription className="text-sm leading-relaxed text-muted-foreground">
            A concise brief of the preview under your fingertips — shipped version{" "}
            <span className="text-foreground">{versionLabel}</span>
            {payload?.sha ? (
              <>
                {" "}
                at <span className="font-mono text-xs text-foreground">{payload.sha}</span>
              </>
            ) : null}
            {deployedLabel ? <> · deployed {deployedLabel}</> : null}.
          </DialogDescription>
        </DialogHeader>

        <div
          className={cn(
            "min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-inset-lg py-inset-md",
            layout.articleMaxWidth.desktop,
            "mx-auto w-full max-w-none"
          )}
        >
          {loading ? (
            <p className="text-sm leading-relaxed text-muted-foreground">Gathering the brief…</p>
          ) : error ? (
            <p className="text-sm leading-relaxed text-destructive">{error}</p>
          ) : payload && !payload.manifestAvailable ? (
            <div className="space-y-stack-md text-base leading-relaxed text-muted-foreground">
              <p>
                This host is not serving a preview inventory. You are looking at{" "}
                <span className="text-foreground">{payload.versionLabel}</span>
                {payload.sha ? (
                  <>
                    {" "}
                    (<span className="font-mono text-xs">{payload.sha}</span>)
                  </>
                ) : null}
                {payload.isPreview
                  ? ", on a preview deployment without a manifest."
                  : ", on an ordinary deploy."}
              </p>
              <p>
                When{" "}
                <span className="font-mono text-xs text-foreground">ORGANIC_PREVIEW_MANIFEST</span>{" "}
                is set on the server, this page lists the included pull requests with deep links to
                try them.
              </p>
            </div>
          ) : payload ? (
            <article className="space-y-stack-lg">
              <p className="text-base leading-relaxed text-foreground/90">
                {payload.isPreview
                  ? "This preview folds stable work into one running surface. Each entry below is a named path into what changed — open the deep link to try it, or the pull request for the trail."
                  : "Inventory for the running build. Prefer the deep links when you want the feature under your hands."}
              </p>

              {payload.prs.length === 0 ? (
                <p className="text-sm leading-relaxed text-muted-foreground">
                  The manifest is present but lists no pull requests yet.
                </p>
              ) : (
                <section className={cn(card, "overflow-hidden")}>
                  <h3 className={cn(sectionLabel, takeaway.padding.compact, "pb-0")}>
                    Included work
                  </h3>
                  <ul className={cn(takeaway.listGap.compact, takeaway.innerPadding.compact)}>
                    {payload.prs.map((pr) => (
                      <li
                        key={pr.number}
                        className="space-y-stack-xs border-t border-border/60 pt-inset-sm first:border-t-0 first:pt-0"
                      >
                        <div className="flex flex-wrap items-baseline gap-inline-sm">
                          <h4 className="font-commissioner text-base font-light tracking-tight text-foreground">
                            {pr.title}
                          </h4>
                          <span className="font-mono text-xs text-muted-foreground">
                            #{pr.number} · {pr.sha}
                          </span>
                        </div>
                        <p className="text-sm leading-relaxed text-muted-foreground">
                          {pr.description ??
                            "A focused change on this preview — follow the link to see it in place."}
                        </p>
                        <div className="flex flex-wrap gap-inline-sm">
                          {pr.path ? (
                            <Link
                              className="organic-focus organic-lumen-interactive inline-flex min-h-11 items-center rounded-md px-inset-sm text-sm text-foreground hover:text-foreground"
                              href={pr.path}
                              onClick={() => onOpenChange(false)}
                            >
                              Try {tryPathLabel(pr.path)}
                            </Link>
                          ) : null}
                          <a
                            className="organic-focus organic-lumen-interactive inline-flex min-h-11 items-center gap-inline-xs rounded-md px-inset-sm text-sm text-muted-foreground hover:text-foreground"
                            href={pr.prUrl}
                            rel="noreferrer"
                            target="_blank"
                          >
                            Pull request
                            <ExternalLink aria-hidden className="size-3.5 shrink-0" />
                          </a>
                        </div>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </article>
          ) : (
            <p className="text-sm leading-relaxed text-muted-foreground">Gathering the brief…</p>
          )}
        </div>

        <footer className="shrink-0 border-t border-border px-inset-lg py-inset-sm">
          <Link
            className="organic-focus organic-lumen-interactive inline-flex min-h-11 items-center rounded-md px-inset-sm text-sm text-muted-foreground hover:text-foreground"
            href="/release-notes"
            onClick={() => onOpenChange(false)}
          >
            Public release notes
          </Link>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
