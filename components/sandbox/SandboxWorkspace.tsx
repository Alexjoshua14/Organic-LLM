"use client";

import type { ReactNode } from "react";

import { useEffect, useLayoutEffect, useRef } from "react";

import { cn } from "@/lib/utils";

/** Within this distance of the end, a stage stays pinned to its latest message. */
const PINNED_SLACK_PX = 4;

export type SandboxStage = {
  /** Names the stage's scroll region. */
  label: string;
  /** Widest the messages and composer may be, so both follow one viewport preset. */
  maxWidthPx?: number;
  className?: string;
  /** Open at the latest message, as a chat does, and stay there while the composer grows. */
  startAtEnd?: boolean;
  /** Below the two-column size the sidebar is a panel that a button on the page opens. */
  sidebar: { id: string; label: string; open: boolean };
};

type SandboxWorkspaceProps = {
  sidebar: ReactNode;
  children: ReactNode;
  composer?: ReactNode;
  stage?: SandboxStage;
};

/**
 * Sidebar beside a work area with the composer at its foot.
 *
 * By default the page owns scrolling and the composer sticks to the bottom of it, in flow so the
 * last result can scroll clear of it. With `stage` the workspace fills the height its parent gives
 * it: the messages scroll in their own region, which ends where the composer begins, and the
 * sidebar scrolls on its own.
 */
export function SandboxWorkspace({ stage, ...props }: SandboxWorkspaceProps) {
  if (stage) return <StageWorkspace stage={stage} {...props} />;

  const { sidebar, children, composer } = props;

  return (
    <div className="flex min-w-0 flex-1 flex-col gap-stack-md @4xl:flex-row @4xl:gap-6 @6xl:gap-8">
      <aside className="min-w-0 @4xl:w-60 @4xl:shrink-0 @6xl:w-72">{sidebar}</aside>
      <section className="mx-auto flex w-full min-w-0 max-w-5xl flex-1 flex-col">
        <div className="flex-1 space-y-stack-lg wrap-anywhere">{children}</div>
        <footer className="scroll-area-safe-bottom sticky bottom-0 z-10 bg-linear-to-t from-background via-background to-transparent pt-stack-xl">
          {composer}
        </footer>
      </section>
    </div>
  );
}

function StageWorkspace({
  sidebar,
  children,
  composer,
  stage,
}: SandboxWorkspaceProps & { stage: SandboxStage }) {
  const regionRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const startAtEnd = stage.startAtEnd ?? false;

  useLayoutEffect(() => {
    const region = regionRef.current;
    const content = contentRef.current;

    if (!startAtEnd || !region || !content) return;

    let pinned = true;
    let { clientHeight, scrollHeight } = region;
    const measure = () => {
      const resized = region.clientHeight !== clientHeight || region.scrollHeight !== scrollHeight;

      ({ clientHeight, scrollHeight } = region);

      return resized;
    };
    const toEnd = () => {
      measure();
      if (pinned) region.scrollTop = region.scrollHeight;
    };
    const onScroll = () => {
      // A queued scroll event can arrive after a resize and before the observer. That distance from
      // the end is the resize's, not the reader's, so leave it to the observer.
      if (measure()) return;
      pinned = scrollHeight - clientHeight - region.scrollTop <= PINNED_SLACK_PX;
    };

    toEnd();
    region.addEventListener("scroll", onScroll, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(toEnd);

    observer?.observe(region);
    observer?.observe(content);

    return () => {
      region.removeEventListener("scroll", onScroll);
      observer?.disconnect();
    };
  }, [startAtEnd]);

  // The document itself is locked, so page keys pressed before anything has focus go to the stage.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const region = regionRef.current;

      if (!region || event.defaultPrevented || event.target !== document.body) return;
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== "PageDown" && event.key !== "PageUp") return;
      event.preventDefault();
      region.scrollBy({ top: region.clientHeight * (event.key === "PageDown" ? 1 : -1) });
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-stack-md @4xl:flex-row @4xl:gap-6 @6xl:gap-8">
      <aside
        aria-label={stage.sidebar.label}
        className={cn(
          "max-h-1/2 min-h-0 min-w-0 overflow-y-auto overscroll-contain focus-visible:bg-muted/50 focus-visible:outline-hidden @4xl:block @4xl:max-h-none @4xl:w-60 @4xl:shrink-0 @6xl:w-72",
          !stage.sidebar.open && "hidden"
        )}
        id={stage.sidebar.id}
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- A named scroll region needs keyboard focus for native scrolling.
        tabIndex={0}
      >
        {sidebar}
      </aside>
      {/* Never shorter than the composer and a strip of messages: stacked, the sidebar gives way. */}
      <section className="flex min-w-0 shrink-0 grow basis-auto flex-col @4xl:min-h-0 @4xl:flex-1">
        <div
          className={cn(
            "mx-auto flex w-full max-w-5xl shrink-0 grow basis-auto flex-col",
            stage.className
          )}
          style={{ maxWidth: stage.maxWidthPx }}
        >
          <div
            ref={regionRef}
            aria-label={stage.label}
            className="h-0 min-h-24 grow overflow-y-auto overscroll-contain wrap-anywhere focus-visible:bg-muted/50 focus-visible:outline-hidden"
            role="region"
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- A named scroll region needs keyboard focus for native scrolling.
            tabIndex={0}
          >
            <div ref={contentRef} className="flex min-h-full flex-col">
              {children}
            </div>
          </div>
          {composer ? <div className="shrink-0 pt-stack-sm">{composer}</div> : null}
        </div>
      </section>
    </div>
  );
}
