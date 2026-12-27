"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import { ExternalLink } from "lucide-react";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/third-party/ui/dialog";
import { glass } from "@/components/design-system/primitives";
import { useIsAdmin } from "@/hooks/use-is-admin";
import { APP_VERSION_LABEL, RELEASE_BUILD_ID } from "@/lib/app-version";
import {
  briefPathLabel,
  curateBriefPrs,
  humanBriefTitle,
  type BriefPr,
} from "@/lib/release-notes/preview-brief";
import { card, sectionLabel, title as titleToken } from "@/lib/rabbit-holes/designTokens";
import { cn } from "@/lib/utils";

type AdminReleasePayload = {
  buildId: string;
  version: string;
  versionLabel: string;
  sha: string | null;
  isPreview: boolean;
  manifestAvailable: boolean;
  deployedAt: string | null;
  prs: BriefPr[];
};

type ReleaseDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Element that opened the dialog; receives focus when it closes without navigating. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** Called when an internal link is followed, so the host surface can dismiss too. */
  onNavigate?: () => void;
};

const linkQuiet =
  "organic-focus organic-lumen-interactive inline-flex min-h-11 items-center gap-inline-xs rounded-md px-inset-sm text-sm text-muted-foreground hover:text-foreground";
const linkPrimary =
  "organic-focus organic-lumen-interactive inline-flex min-h-11 items-center rounded-md px-inset-sm text-sm text-foreground";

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

function MetaChip({ children }: { children: ReactNode }) {
  return (
    <span className="inline-flex min-h-8 items-center rounded-md border border-border/60 bg-background/40 px-inset-sm font-mono text-xs text-muted-foreground">
      {children}
    </span>
  );
}

function FeatureLead({
  pr,
  onNavigate,
}: {
  pr: BriefPr;
  onNavigate: () => void;
}) {
  const headline = humanBriefTitle(pr.title);
  const dek = pr.description?.trim() || null;

  return (
    <section
      className={cn(glass({ opaque: true }), "rounded-lg border-border/60 p-inset-lg")}
      aria-labelledby={`release-lead-${pr.number}`}
    >
      <p className={sectionLabel}>Try first</p>
      <h3
        id={`release-lead-${pr.number}`}
        className={cn(titleToken.base, "mt-stack-sm text-2xl leading-snug sm:text-3xl")}
      >
        {headline}
      </h3>
      {dek ? (
        <p className="mt-stack-sm max-w-prose text-base leading-relaxed text-muted-foreground">
          {dek}
        </p>
      ) : null}
      <div className="mt-stack-md flex flex-wrap items-center gap-inline-sm">
        {pr.path ? (
          <Link className={linkPrimary} href={pr.path} onClick={onNavigate}>
            Open {briefPathLabel(pr.path)}
          </Link>
        ) : null}
        <a className={linkQuiet} href={pr.prUrl} rel="noreferrer" target="_blank">
          #{pr.number}
          <ExternalLink aria-hidden className="size-3.5 shrink-0" />
        </a>
        <span className="font-mono text-xs text-muted-foreground/80">{pr.sha}</span>
      </div>
    </section>
  );
}

function ChangeRow({
  pr,
  onNavigate,
}: {
  pr: BriefPr;
  onNavigate: () => void;
}) {
  const headline = humanBriefTitle(pr.title);

  return (
    <li className="border-t border-border/50 first:border-t-0">
      <div className="flex flex-col gap-stack-xs py-inset-md sm:flex-row sm:items-baseline sm:justify-between sm:gap-inline-md">
        <div className="min-w-0 space-y-stack-xs">
          <h4 className="font-commissioner text-base font-light tracking-tight text-foreground">
            {headline}
          </h4>
          {pr.description ? (
            <p className="text-sm leading-relaxed text-muted-foreground line-clamp-2">
              {pr.description}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-inline-xs">
          {pr.path ? (
            <Link className={linkPrimary} href={pr.path} onClick={onNavigate}>
              Open
            </Link>
          ) : null}
          <a className={linkQuiet} href={pr.prUrl} rel="noreferrer" target="_blank">
            #{pr.number}
            <ExternalLink aria-hidden className="size-3.5 shrink-0" />
          </a>
        </div>
      </div>
    </li>
  );
}

export function ReleaseDialog({
  open,
  onOpenChange,
  returnFocusRef,
  onNavigate,
}: ReleaseDialogProps) {
  const isAdmin = useIsAdmin();
  const navigatedRef = useRef(false);
  const [payload, setPayload] = useState<AdminReleasePayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!open || isAdmin !== true) {
      setPayload(null);
      setError(null);
      return;
    }

    const ac = new AbortController();

    setPayload(null);
    setLoading(true);
    setError(null);

    void (async () => {
      try {
        const res = await fetch("/api/admin/release", {
          cache: "no-store",
          credentials: "include",
          signal: ac.signal,
          headers: { Accept: "application/json" },
        });

        if (ac.signal.aborted) return;
        if (res.status === 403) {
          setError("This release brief is only available to admins.");
          setPayload(null);
          setLoading(false);

          return;
        }

        if (!res.ok) {
          setError("Could not load the release brief.");
          setPayload(null);
          setLoading(false);

          return;
        }

        const data = (await res.json()) as AdminReleasePayload;

        if (ac.signal.aborted) return;
        if (data.buildId !== RELEASE_BUILD_ID) {
          setError("This build has changed. Reload to check the release brief.");
          setLoading(false);

          return;
        }
        setPayload(data);
        setLoading(false);
      } catch (err) {
        if (ac.signal.aborted) return;
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError("Could not load the release brief.");
        setPayload(null);
        setLoading(false);
      }
    })();

    return () => ac.abort();
  }, [open, isAdmin]);

  const versionLabel = payload?.versionLabel ?? APP_VERSION_LABEL;
  const deployedLabel = formatDeployedAt(payload?.deployedAt ?? null);
  const curated = useMemo(
    () => curateBriefPrs(payload?.prs ?? []),
    [payload?.prs]
  );
  const close = () => {
    navigatedRef.current = true;
    onOpenChange(false);
    onNavigate?.();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className={cn(
          "flex max-h-dvh w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl",
          "organic-focus-scope border-border/60 bg-background/95 backdrop-blur-sm"
        )}
        closeClassName="right-inset-sm top-inset-sm opacity-80 hover:opacity-100"
        onCloseAutoFocus={(event) => {
          const target = returnFocusRef?.current;

          if (navigatedRef.current || !target) {
            navigatedRef.current = false;

            return;
          }

          event.preventDefault();
          target.focus();
        }}
      >
        <DialogHeader className="shrink-0 space-y-stack-sm border-b border-border/70 px-inset-lg py-inset-lg pr-inset-2xl text-left sm:px-inset-xl">
          <p className={sectionLabel}>{payload?.isPreview ? "Running preview" : "Current build"}</p>
          <DialogTitle
            className={cn(titleToken.base, "text-3xl leading-none tracking-tight sm:text-4xl")}
          >
            {versionLabel}
          </DialogTitle>
          <DialogDescription asChild>
            <div className="flex min-h-11 flex-wrap items-center gap-inline-sm pt-stack-xs">
              {loading && !payload ? (
                <span className="text-sm text-muted-foreground">Reading live inventory…</span>
              ) : (
                <>
                  {payload?.sha ? <MetaChip>{payload.sha}</MetaChip> : null}
                  {deployedLabel ? (
                    <span className="text-sm text-muted-foreground">{deployedLabel}</span>
                  ) : null}
                  {payload ? (
                    <span className="text-sm text-muted-foreground">
                      {payload.isPreview ? "Preview host" : "Deploy"}
                      {!payload.manifestAvailable ? " · no inventory" : null}
                    </span>
                  ) : null}
                </>
              )}
            </div>
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-64 flex-1 overflow-y-auto overflow-x-hidden px-inset-lg py-inset-lg sm:px-inset-xl">
          {loading && !payload ? (
            <div className="space-y-stack-md" aria-busy="true">
              <div className={cn(card, "h-32 animate-pulse opacity-60")} />
              <div className={cn(card, "h-24 animate-pulse opacity-40")} />
            </div>
          ) : error ? (
            <p className="text-sm leading-relaxed text-destructive">{error}</p>
          ) : payload && !payload.manifestAvailable ? (
            <div className="space-y-stack-md text-base leading-relaxed text-muted-foreground">
              <p>Preview details are unavailable for this build.</p>
              <p className="text-sm">
                {payload.sha
                  ? "Open the public release notes to see which changes could be verified."
                  : "We couldn’t verify the preview inventory against the running revision."}
              </p>
            </div>
          ) : payload ? (
            <article className="space-y-stack-2xl">
              {curated.lead ? (
                <FeatureLead pr={curated.lead} onNavigate={close} />
              ) : (
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Manifest present, but no pull requests listed yet.
                </p>
              )}

              {curated.rest.length > 0 ? (
                <section className="space-y-stack-sm" aria-labelledby="release-also">
                  <h3 id="release-also" className={sectionLabel}>
                    Also in this build
                  </h3>
                  <ul className={cn(card, "overflow-hidden px-inset-md")}>
                    {curated.rest.map((pr) => (
                      <ChangeRow key={pr.number} pr={pr} onNavigate={close} />
                    ))}
                  </ul>
                </section>
              ) : null}
            </article>
          ) : (
            <p className="text-sm leading-relaxed text-muted-foreground">Reading live inventory…</p>
          )}
        </div>

        <footer className="shrink-0 border-t border-border/70 px-inset-lg py-inset-sm sm:px-inset-xl">
          <div className="flex flex-wrap items-center justify-between gap-inline-sm">
            <Link className={linkQuiet} href="/release-notes" onClick={close}>
              Public release notes
            </Link>
            {payload?.sha ? (
              <span className="font-mono text-xs text-muted-foreground/70">rev {payload.sha}</span>
            ) : null}
          </div>
        </footer>
      </DialogContent>
    </Dialog>
  );
}
