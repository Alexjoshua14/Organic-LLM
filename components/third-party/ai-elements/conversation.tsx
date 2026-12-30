"use client";

import type { ComponentProps } from "react";
import type { GetTargetScrollTop } from "use-stick-to-bottom";

import { ArrowDownIcon } from "lucide-react";
import {
  createContext,
  useCallback,
  useContext,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
} from "react";
import { StickToBottom, useStickToBottomContext } from "use-stick-to-bottom";

import { followNearEnd } from "@/lib/dom/follow-near-end";
import { keepEndInView } from "@/lib/dom/keep-end-in-view";
import { rememberScrollTop } from "@/lib/dom/remember-scroll-top";
import { cn } from "@/lib/utils";
import { Button } from "@/components/third-party/ui/button";

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

function subscribeToReducedMotion(onChange: () => void) {
  const media = window.matchMedia?.(REDUCED_MOTION_QUERY);

  media?.addEventListener("change", onChange);

  return () => media?.removeEventListener("change", onChange);
}

function readReducedMotion() {
  return window.matchMedia?.(REDUCED_MOTION_QUERY).matches === true;
}

function useConversationReducedMotion() {
  return useSyncExternalStore(subscribeToReducedMotion, readReducedMotion, () => false);
}

/**
 * Within a pixel of the end, following has arrived. Easing gets ever closer without reaching the
 * end, so it would otherwise keep writing a scroll position while the thread is idle.
 */
const settledEnd: GetTargetScrollTop = (end, { scrollElement }) => {
  const position = scrollElement.scrollTop;

  return position < end && end - position < 1 ? position : end;
};

type FollowerProps = ComponentProps<typeof StickToBottom>;

export type ConversationProps = Omit<FollowerProps, "resize"> & {
  resize?: FollowerProps["resize"] | false;
};

// The follower supports initial={false}, but treats a false resize animation as a spring.
// In manual mode, cancel the queued follow before its frame. Its own observer still keeps
// the jump button and the initial position in sync. Ordinary threads need no extra observer.
function ManualResize() {
  const { contentRef, stopScroll } = useStickToBottomContext();

  useLayoutEffect(() => {
    const content = contentRef.current;

    if (!content) return;
    let previousHeight: number | undefined;
    const observer = new ResizeObserver(([entry]) => {
      const height = entry.contentRect.height;

      if (previousHeight !== undefined && height > previousHeight) stopScroll();
      previousHeight = height;
    });

    observer.observe(content);

    return () => observer.disconnect();
  }, [contentRef, stopScroll]);

  return null;
}

/** How content growth is followed, for the content to resume the same way. */
const ResizeContext = createContext<ConversationProps["resize"]>("smooth");

export const Conversation = ({
  children,
  className,
  initial = "instant",
  resize = "smooth",
  ...props
}: ConversationProps) => {
  const reduceMotion = useConversationReducedMotion();

  return (
    // An explicit resize={false} stays off, with or without reduced motion.
    <ResizeContext.Provider value={resize && reduceMotion ? "instant" : resize}>
      <StickToBottom
        className={cn("relative flex-1 overflow-y-hidden", className)}
        initial={reduceMotion && initial !== false ? "instant" : initial}
        resize={reduceMotion || resize === false ? "instant" : resize}
        role="log"
        targetScrollTop={settledEnd}
        {...props}
      >
        {resize === false
          ? (context) => (
              <>
                {typeof children === "function" ? children(context) : children}
                <ManualResize />
              </>
            )
          : children}
      </StickToBottom>
    </ResizeContext.Provider>
  );
};

export type ConversationContentProps = ComponentProps<typeof StickToBottom.Content> & {
  initialBottomKey?: string;
};

export const ConversationContent = ({
  className,
  initialBottomKey,
  scrollClassName,
  ...props
}: ConversationContentProps) => {
  const { contentRef, scrollRef, scrollToBottom, state, stopScroll } = useStickToBottomContext();
  const resize = useContext(ResizeContext);
  const resizeRef = useRef(resize);
  const follows = resize !== false;

  // The follower steps from the position it reads, so that has to be the one it last asked for.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;

    return scroller ? rememberScrollTop(scroller) : undefined;
  }, [scrollRef]);

  // Wait for sibling layout effects (including a compact composer stacking its tools)
  // to finish this commit, still before paint. Leave later resizes to the follower.
  useLayoutEffect(() => {
    if (!initialBottomKey) return;
    let active = true;

    queueMicrotask(() => {
      if (active && state.isAtBottom) state.scrollTop = state.calculatedTargetScrollTop;
    });

    return () => {
      active = false;
    };
  }, [initialBottomKey, state]);

  useLayoutEffect(() => {
    resizeRef.current = resize;
  }, [resize]);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;

    return scroller && content ? keepEndInView(scroller, content, state) : undefined;
  }, [contentRef, scrollRef, state]);

  // The follower lets go on the smallest upward movement; this brings a nearby reader back.
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const content = contentRef.current;

    if (!follows || !scroller || !content) return;

    return followNearEnd(scroller, content, {
      isFollowing: () => state.isAtBottom,
      start: () => void scrollToBottom({ animation: resizeRef.current || undefined }),
      stop: stopScroll,
    });
  }, [contentRef, follows, scrollRef, scrollToBottom, state, stopScroll]);

  return (
    <StickToBottom.Content
      className={cn("flex flex-col gap-8 p-4 w-full", className)}
      scrollClassName={cn("conversation-scroll", scrollClassName)}
      {...props}
    />
  );
};

export type ConversationEmptyStateProps = ComponentProps<"div"> & {
  title?: string;
  description?: string;
  icon?: React.ReactNode;
};

export const ConversationEmptyState = ({
  className,
  title = "No messages yet",
  description = "Start a conversation to see messages here",
  icon,
  children,
  ...props
}: ConversationEmptyStateProps) => (
  <div
    className={cn(
      "flex size-full flex-col items-center justify-center gap-3 p-8 text-center",
      className
    )}
    {...props}
  >
    {children ?? (
      <>
        {icon && <div className="text-muted-foreground">{icon}</div>}
        <div className="space-y-1">
          <h3 className="font-medium text-sm">{title}</h3>
          {description && <p className="text-muted-foreground text-sm">{description}</p>}
        </div>
      </>
    )}
  </div>
);

export type ConversationScrollButtonProps = ComponentProps<typeof Button>;

export const ConversationScrollButton = ({
  className,
  ...props
}: ConversationScrollButtonProps) => {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext();
  const reduceMotion = useConversationReducedMotion();

  const handleScrollToBottom = useCallback(() => {
    scrollToBottom(reduceMotion ? { animation: "instant" } : undefined);
  }, [reduceMotion, scrollToBottom]);

  return (
    !isAtBottom && (
      <Button
        aria-label="Scroll to latest message"
        className={cn("absolute bottom-4 left-[50%] translate-x-[-50%] rounded-full", className)}
        size="icon"
        type="button"
        variant="outline"
        onClick={handleScrollToBottom}
        {...props}
      >
        <ArrowDownIcon aria-hidden="true" className="size-4" />
      </Button>
    )
  );
};
