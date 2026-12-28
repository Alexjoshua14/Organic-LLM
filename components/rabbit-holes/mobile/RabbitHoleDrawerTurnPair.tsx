"use client";

import type { UIMessage } from "ai";
import type { DrawerChatTurn } from "@/lib/rabbit-holes/drawer-turns";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef } from "react";

import { ChatMessage } from "@/components/chat/chat-message";
import { UserMessageSurface } from "@/components/chat/user-message-surface";
import { ChatReasoning, ChatThinking } from "@/components/chat/chat-loading";
import { glass } from "@/components/design-system/primitives";
import { useDrawerTurnSwipe } from "@/hooks/use-drawer-turn-swipe";
import { OPTIMISTIC_MESSAGE_RECEIVED_LABEL } from "@/lib/chat/optimistic-ai-action";
import { cn } from "@/lib/utils";

type RabbitHoleDrawerTurnPairProps = {
  turn: DrawerChatTurn | null;
  turnIndex: number;
  turnCount: number;
  chatId: string;
  isStreaming?: boolean;
  aiActionMessage?: string;
  swipeDirection?: "older" | "newer" | null;
  onTurnIndexChange: (index: number) => void;
  aiBlockRef?: React.RefObject<HTMLDivElement | null>;
  aiScrollClassName?: string;
  className?: string;
};

export function RabbitHoleDrawerTurnPair({
  turn,
  turnIndex,
  turnCount,
  chatId,
  isStreaming = false,
  aiActionMessage,
  swipeDirection,
  onTurnIndexChange,
  aiBlockRef: aiBlockRefProp,
  aiScrollClassName,
  className,
}: RabbitHoleDrawerTurnPairProps) {
  const reduceMotion = useReducedMotion();
  const internalAiRef = useRef<HTMLDivElement>(null);
  const aiScrollRef = aiBlockRefProp ?? internalAiRef;
  const { onTouchStart, onTouchEnd } = useDrawerTurnSwipe({
    turnCount,
    turnIndex,
    onTurnIndexChange,
    aiScrollRef,
  });

  const slideY = swipeDirection === "older" ? -24 : swipeDirection === "newer" ? 24 : 0;
  const canGoPrevTurn = turnIndex > 0;
  const canGoNextTurn = turnIndex < turnCount - 1;

  return (
    <div
      className={cn("flex min-h-0 flex-col gap-2.5", className)}
      onTouchEnd={onTouchEnd}
      onTouchStart={onTouchStart}
    >
      {turnCount > 1 ? (
        <div className="flex items-center justify-between gap-2 rounded-lg border border-border/35 bg-background-secondary/20 px-2 py-1">
          <button
            aria-label="Previous turn"
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
            disabled={!canGoPrevTurn}
            type="button"
            onClick={() => onTurnIndexChange(turnIndex - 1)}
          >
            <ChevronLeft aria-hidden className="size-3.5" />
          </button>
          <p className="text-center font-mono text-2xs uppercase tracking-[0.2em] text-muted-foreground">
            Turn {turnIndex + 1} / {turnCount}
          </p>
          <button
            aria-label="Next turn"
            className="inline-flex size-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground disabled:pointer-events-none disabled:opacity-35"
            disabled={!canGoNextTurn}
            type="button"
            onClick={() => onTurnIndexChange(turnIndex + 1)}
          >
            <ChevronRight aria-hidden className="size-3.5" />
          </button>
        </div>
      ) : null}

      <AnimatePresence initial={false} mode="wait">
        <motion.div
          key={turn?.user.id ?? `empty-${turnIndex}`}
          animate={{ opacity: 1, y: 0 }}
          className="flex min-h-0 flex-col gap-2.5"
          exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: slideY }}
          initial={reduceMotion ? { opacity: 1 } : { opacity: 0, y: -slideY }}
          transition={{ duration: reduceMotion ? 0 : 0.22 }}
        >
          {turn ? (
            <>
              <div className="flex justify-end">
                <UserMessageSurface
                  className="max-w-[92%] text-sm [--cl-lumen-chip-radius:var(--radius-2xl)_var(--radius-2xl)_var(--radius-md)]"
                  surfaceClassName="rounded-2xl rounded-br-md px-3.5 py-2.5"
                >
                  <ChatMessage chatId={chatId} embedded message={turn.user} />
                </UserMessageSurface>
              </div>
              <div
                ref={aiScrollRef}
                className={cn(
                  "min-w-0 rounded-2xl rounded-bl-md px-3.5 py-3 text-sm",
                  glass({ opaque: true }),
                  aiScrollClassName
                )}
              >
                {turn.assistant ? (
                  <ChatMessage chatId={chatId} embedded isLastMessage message={turn.assistant} />
                ) : isStreaming ? (
                  aiActionMessage?.toLowerCase().includes("reason") ? (
                    <ChatReasoning text={aiActionMessage} />
                  ) : (
                    <ChatThinking text={aiActionMessage ?? OPTIMISTIC_MESSAGE_RECEIVED_LABEL} />
                  )
                ) : (
                  <p className="text-sm text-muted-foreground">Waiting for a reply…</p>
                )}
              </div>
            </>
          ) : (
            <p className="py-6 text-center text-sm text-muted-foreground">
              Ask a question to start the conversation.
            </p>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

export type { UIMessage };
