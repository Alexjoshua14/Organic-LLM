import type { CSSProperties, ReactNode } from "react";

import { threadLayout } from "./thread-layout";
import { ThreadLoadingComposer } from "./thread-loading-composer";
import { UserMessageSurface } from "./user-message-surface";

import Page from "@/components/layout/page";
import { PerfMark } from "@/components/perf/perf-mark";
import { Skeleton } from "@/components/third-party/ui/skeleton";
import {
  CHAT_PAGE_LOADING_BREATHE_S,
  CHAT_PAGE_LOADING_ENTER_S,
  CHAT_PAGE_LOADING_EXIT_S,
} from "@/lib/chat/chat-page-loading-timing";
import { PERF_PHASES } from "@/lib/perf/journeys";
import { cn } from "@/lib/utils";

import "@/styles/ChatPageLoading.css";

type ChatPageLoadingProps = {
  /** Skip the real navigation mark in previews. */
  markPerf?: boolean;
  /** Arcadia keeps its Page and multiagent board across thread changes. */
  framed?: boolean;
  className?: string;
  surface?: "chat" | "arcadia" | "spark";
  compact?: boolean;
  conversationHidden?: boolean;
  composerSlot?: ReactNode;
};

const timing = {
  "--cpl-enter-s": `${CHAT_PAGE_LOADING_ENTER_S}s`,
  "--cpl-breathe-s": `${CHAT_PAGE_LOADING_BREATHE_S}s`,
  "--cpl-exit-s": `${CHAT_PAGE_LOADING_EXIT_S}s`,
} as CSSProperties;

function Bar({ className }: { className: string }) {
  return (
    <Skeleton className={cn("h-3 animate-none rounded-full bg-muted-foreground/15", className)} />
  );
}

function ThreadPreview({ arcadia }: { arcadia: boolean }) {
  return (
    <div
      aria-hidden
      className={cn(
        "pointer-events-none flex min-h-0 flex-1 flex-col justify-end overflow-hidden px-4 pt-16 pb-inset-sm mask-t-from-75% mask-t-to-95%",
        !arcadia && "[scrollbar-gutter:stable]"
      )}
    >
      <div
        className={cn(threadLayout.column, "thread-preview shrink-0 gap-8")}
        data-loading-column=""
      >
        <UserMessageSurface
          className="mb-4 w-2/5 max-w-56 place-self-end opacity-50"
          surfaceClassName="flex h-14 items-center px-inset-lg"
        >
          <Bar className="w-full" />
        </UserMessageSurface>
        <div className="flex flex-col gap-stack-md p-4 opacity-50">
          <Bar className="w-5/6" />
          <Bar className="w-11/12" />
          <Bar className="w-1/2" />
        </div>
        <UserMessageSurface
          className="mb-4 w-3/5 max-w-80 place-self-end"
          surfaceClassName="flex h-14 items-center px-inset-lg"
        >
          <Bar className="w-full" />
        </UserMessageSurface>
        <div className="flex flex-col gap-stack-2xl p-4">
          <Bar className="h-4 w-3/5 max-w-96" />
          <div className="flex flex-col gap-stack-md">
            <Bar className="w-full" />
            <Bar className="w-11/12" />
            <Bar className="w-2/3" />
          </div>
          <div className="flex flex-col gap-stack-md">
            <Bar className="w-5/6" />
            <Bar className="w-2/5" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function ChatPageLoading({
  markPerf = true,
  framed = true,
  className,
  surface = "chat",
  compact = false,
  conversationHidden = false,
  composerSlot,
}: ChatPageLoadingProps) {
  const arcadia = surface === "arcadia";
  const content = (
    <>
      {markPerf ? <PerfMark name={PERF_PHASES.chatLoadingShown} /> : null}
      <div className={cn("w-full h-full", className)} style={timing}>
        <span aria-busy="true" aria-live="polite" className="sr-only" role="status">
          {arcadia ? "Loading thread" : "Loading chat"}
        </span>
        {surface === "spark" ? (
          <div aria-hidden className="chat-page-loading">
            <div className="chat-page-loading__presence" />
          </div>
        ) : (
          <div
            className={cn(
              threadLayout.frame,
              !arcadia && threadLayout.viewport,
              conversationHidden ? "h-auto" : "h-full"
            )}
            data-thread-loading={surface}
          >
            {!conversationHidden && <ThreadPreview arcadia={arcadia} />}
            <div className={threadLayout.dock}>
              <div className={threadLayout.composer}>
                {composerSlot}
                <ThreadLoadingComposer compact={compact} />
              </div>
            </div>
          </div>
        )}
      </div>
    </>
  );

  return framed ? <Page>{content}</Page> : content;
}
