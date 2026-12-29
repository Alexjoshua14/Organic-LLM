"use client";

import type { UIMessage } from "ai";

import { motion, useReducedMotion } from "framer-motion";
import { ListTodo, XIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { ChatMessageMarkdown } from "../chat-message-markdown";
import { ComposerActionButton } from "../composer-action-button";

import ShinyText from "@/components/ShinyText";
import { glass } from "@/components/design-system/primitives";
import { getChatErrorMessage } from "@/lib/chat/error-messages";
import { messagePlainText } from "@/lib/chat/btw-message-text";
import { btwTicketCalls, latestOpenedTicket, type SideTicket } from "@/lib/chat/btw-tickets";
import { cn } from "@/lib/utils";

/** Entrance settles; exit clears faster (design backbone principle 2). */
const BTW_PANEL_ENTER_S = 0.2;
const BTW_PANEL_EXIT_S = 0.14;

type BtwPanelProps = {
  messages: UIMessage[];
  status: "submitted" | "streaming" | "ready" | "error";
  error?: Error;
  onClose: () => void;
  /** Bring back a ticket this side thread opened. */
  onShowTicket?: (ticket: SideTicket) => void;
  /** Placement is the parent's call: the panel floats over the conversation, above the composer. */
  className?: string;
  contextDescription?: string;
  emptyMessage?: string;
};

/** What the side thread is busy with, or null once an answer is arriving or done. */
function activityLabel(messages: UIMessage[], status: BtwPanelProps["status"]): string | null {
  if (status === "submitted") return "Thinking";
  const last = messages.at(-1);

  if (status !== "streaming" || last?.role !== "assistant") return null;
  const running = btwTicketCalls(last).find((call) => call.state === "running");

  return running?.label ?? (messagePlainText(last) ? null : "Thinking");
}

/** A ticket this answer opened. Pressing it opens the ticket again. */
function TicketRow({ ticket, onShow }: { ticket: SideTicket; onShow?: () => void }) {
  const { id, title } = ticket.issue;

  return (
    <button
      aria-label={`Open ${id}: ${title}`}
      className="organic-focus organic-lumen-interactive flex min-h-11 w-full items-center gap-inline-sm rounded-lg border border-border/60 bg-background/50 px-inset-sm text-start text-foreground"
      data-side-ticket-row={id}
      type="button"
      onClick={onShow}
    >
      <ListTodo aria-hidden="true" className="size-4 shrink-0 text-accent" />
      <span className="shrink-0 font-mono text-xs text-muted-foreground">{id}</span>
      <span className="min-w-0 truncate">{title}</span>
    </button>
  );
}

/**
 * The `/btw` side thread, floating above CoreInput on the glass material. While it is open
 * CoreInput sends here, with its own settings; closing drops the exchange and snaps CoreInput back.
 * The question reads as a right-aligned glass bubble, as in the main chat; the answer is plain
 * prose, so the two never blend.
 */
export function BtwPanel({
  messages,
  status,
  error,
  onClose,
  onShowTicket,
  className,
  contextDescription = "Side question · sees a compact snapshot of this thread · not saved",
  emptyMessage = "Ask anything on the side. The thread keeps its place; close this to return.",
}: BtwPanelProps) {
  const reduceMotion = useReducedMotion();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const activity = activityLabel(messages, status);
  const openedId = latestOpenedTicket(messages.slice(-1))?.ticket.issue.id;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      // An open menu (e.g. the model picker) takes this Escape for itself.
      if (document.querySelector("[data-radix-popper-content-wrapper]")) return;
      onClose();
    };

    window.addEventListener("keydown", onKeyDown);

    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // Follow the answer as it streams; the panel is short enough that this never fights reading.
  useEffect(() => {
    const el = scrollRef.current;

    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, status]);

  return (
    <motion.section
      animate={{ opacity: 1, y: 0, transition: { duration: BTW_PANEL_ENTER_S, ease: "easeOut" } }}
      aria-label="Side question"
      className={cn(
        glass(),
        "w-full overflow-hidden rounded-xl shadow-lg shadow-black/10",
        className
      )}
      data-btw-panel
      exit={{
        opacity: 0,
        y: reduceMotion ? 0 : 4,
        transition: { duration: BTW_PANEL_EXIT_S, ease: "easeIn" },
      }}
      initial={{ opacity: 0, y: reduceMotion ? 0 : 8 }}
    >
      <header className="flex items-center gap-2 border-b border-border/40 px-3 py-1.5">
        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wide text-foreground/80">
          /btw
        </span>
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {contextDescription}
        </p>
        {/* The composer's own chip: a Lumen rim on hover and keyboard focus, never a fill or ring. */}
        <ComposerActionButton
          aria-label="Close side question"
          className="size-7 min-w-7 p-0"
          title="Close (Esc)"
          onClick={onClose}
        >
          <XIcon className="size-4" />
        </ComposerActionButton>
      </header>
      {/* Announce the state, not every streamed chunk. */}
      <span aria-live="polite" className="sr-only" role="status">
        {status === "submitted" || status === "streaming"
          ? "Answering side question"
          : status === "ready" && messages.some((m) => m.role === "assistant")
            ? `${openedId ? `Opened ${openedId}. ` : ""}Side answer ready`
            : ""}
      </span>
      <div
        ref={scrollRef}
        className="max-h-[min(55dvh,28rem)] space-y-stack-md overflow-y-auto px-3 py-3 text-sm"
      >
        {messages.length === 0 && !activity ? (
          <p className="text-muted-foreground">{emptyMessage}</p>
        ) : null}
        {messages.map((message) => {
          const text = messagePlainText(message);
          const tickets = btwTicketCalls(message).flatMap((call) =>
            // The answer explains a failed lookup; its own message stands in when there is none.
            call.state === "opened" || (call.state === "failed" && !text) ? [call] : []
          );

          if (!text && tickets.length === 0) return null;

          return message.role === "user" ? (
            <div
              key={message.id}
              className={cn(
                glass(),
                "ml-auto w-fit max-w-[85%] rounded-lg px-3 py-2 text-foreground"
              )}
              data-btw-message="user"
            >
              {text}
            </div>
          ) : (
            <div key={message.id} className="space-y-stack-sm" data-btw-message="assistant">
              {tickets.map((call) =>
                call.state === "opened" ? (
                  <TicketRow
                    key={call.callId}
                    ticket={call.ticket}
                    onShow={() => onShowTicket?.(call.ticket)}
                  />
                ) : (
                  <p key={call.callId} className="text-muted-foreground">
                    {call.message}
                  </p>
                )
              )}
              {text ? (
                <div className="prose prose-sm dark:prose-invert max-w-none">
                  <ChatMessageMarkdown wrapCodeBlocks content={text} id={`btw-${message.id}`} />
                </div>
              ) : null}
            </div>
          );
        })}
        {activity ? <ShinyText className="text-sm" text={activity} /> : null}
        {status === "error" && error ? (
          <p className="text-xs text-destructive" role="alert">
            {getChatErrorMessage(error)}
          </p>
        ) : null}
      </div>
    </motion.section>
  );
}
