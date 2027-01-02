"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { ExternalLink, X } from "lucide-react";

import { useStrataEmbed } from "./strata-embed";

import { Button } from "@/components/third-party/ui/button";

import { isEmbeddableStageUrl } from "@/lib/stage/web-url";
import { checkWebGlance } from "@/lib/strata/client-imports";
import { assertSafePublicHttpsUrl } from "@/lib/strata/safe-url";

type GlanceState = "checking" | "framed" | "refused" | "unchecked";

// Held from the start, so the answer doesn't resize the list under the reader.
const FRAME = "h-80 w-full rounded-lg border border-border/50 @lg/editor:h-112";

// The shared check answers "no" for refused framing, error pages and unreachable hosts alike,
// so the copy doesn't pick one. A frame reports "loaded" even when the browser blocked it, so
// the framed copy never says the page arrived.
const STATUS: Record<GlanceState, string> = {
  checking: "Checking whether this page can be previewed…",
  framed: "If this stays blank or looks broken, the site may limit previews. Open the original.",
  refused:
    "This page can’t be previewed here. The site may not allow it, or the page may be unavailable. Open the original to read it.",
  unchecked:
    "Couldn’t check whether this page allows previews. Close this and try again, or open the original.",
};

/**
 * Escape closes the open panel, without also closing the workspace's assistant. It counts from
 * inside `container`, and from the page itself: clicking a panel's plain text leaves focus there.
 */
export function useEscapeToClose(
  container: RefObject<HTMLElement | null>,
  open: boolean,
  close: () => void
) {
  const embed = useStrataEmbed();
  const active = embed?.kind !== "stage" || embed.active;
  const latest = useRef(close);

  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!open || !active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      if (event.target !== document.body && !container.current?.contains(event.target as Node))
        return;
      event.preventDefault();
      latest.current();
    };

    document.addEventListener("keydown", onKeyDown);

    return () => document.removeEventListener("keydown", onKeyDown);
  }, [container, open, active]);
}

/**
 * A read-only look at one web page, inside the search results or the link preview. Nothing here adds a source.
 * Mount it with a key per page, so a late check can't land on a different one.
 */
export function StrataWebGlance({
  id,
  url,
  title,
  onClose,
}: {
  id: string;
  url: string;
  title: string;
  onClose: () => void;
}) {
  const safe = assertSafePublicHttpsUrl(url);
  // Also turns away IP addresses, internal hostnames and this app itself. The page's own hostname
  // is the reliable one: behind a proxy the server may know the app by another.
  const href =
    safe.ok &&
    isEmbeddableStageUrl(safe.href) &&
    safe.hostname.replace(/\.$/, "") !== window.location.hostname
      ? safe.href
      : null;
  const [state, setState] = useState<GlanceState>(href ? "checking" : "refused");
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    // The page may sit at the bottom of a short panel; bring its preview into view. Only on
    // opening: a slow check must not pull the list back once the reader has moved on.
    panel.current?.scrollIntoView?.({ block: "nearest" });
  }, []);

  useEffect(() => {
    if (!href) return;
    const controller = new AbortController();

    checkWebGlance(href, controller.signal)
      .then((embeddable) => {
        if (!controller.signal.aborted) setState(embeddable ? "framed" : "refused");
      })
      .catch(() => {
        if (!controller.signal.aborted) setState("unchecked");
      });

    return () => controller.abort();
  }, [href]);

  return (
    <div
      ref={panel}
      id={id}
      role="region"
      aria-label={`Preview of ${title}`}
      className="flex flex-col gap-stack-sm rounded-xl border border-border/50 bg-background p-inset-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-inline-sm">
        <span className="min-w-0 basis-full truncate text-sm text-muted-foreground @lg/editor:flex-1 @lg/editor:basis-0">
          {safe.ok ? safe.hostname : ""}
        </span>
        {safe.ok && (
          <Button asChild variant="ghost" className="min-h-11 rounded-full">
            <a href={safe.href} target="_blank" rel="noopener noreferrer">
              Open original
              <ExternalLink aria-hidden />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          </Button>
        )}
        <Button
          variant="ghost"
          size="icon"
          className="size-11 shrink-0 rounded-full"
          aria-label="Close preview"
          onClick={onClose}
        >
          <X aria-hidden />
        </Button>
      </div>
      <p role="status" className="text-sm leading-relaxed text-muted-foreground">
        {STATUS[state]}
      </p>
      {state === "checking" && <div aria-hidden className={FRAME} />}
      {href && state === "framed" && (
        // Framed only after the server check, which follows redirects and refuses private hosts
        // and this app's own. That is what makes scripts plus same-origin safe here: the page
        // keeps its own origin, never ours. No forms, popups, downloads or top navigation.
        <iframe
          title={`Preview of ${title}`}
          src={href}
          sandbox="allow-scripts allow-same-origin"
          referrerPolicy="no-referrer"
          className={FRAME}
        />
      )}
    </div>
  );
}
