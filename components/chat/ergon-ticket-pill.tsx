"use client";

import { Children, isValidElement, useRef, useState, type ReactNode } from "react";

import { ErgonTicketQuickViewDialog } from "@/components/chat/ergon-ticket-quick-view-dialog";
import { parseErgonTicketId, splitErgonTicketMentions } from "@/lib/chat/ergon-ticket-id";
import { cn } from "@/lib/utils";

type ErgonTicketPillProps = {
  id: string;
  className?: string;
};

/**
 * Compact inline ticket chip. Renders at text metrics so markdown lines do not shift; fetches
 * only after the owner opens the quick-view.
 */
export function ErgonTicketPill({ id, className }: ErgonTicketPillProps) {
  const ticketId = parseErgonTicketId(id) ?? id.toUpperCase();
  const [open, setOpen] = useState(false);
  const openerRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button
        ref={openerRef}
        type="button"
        className={cn(
          "organic-focus organic-lumen-interactive inline-flex max-w-full items-center rounded-md border border-accent/30 bg-accent/10 px-inset-sm py-0 align-baseline font-mono text-xs font-medium leading-none text-accent",
          "hover:border-accent/45 hover:text-accent",
          className
        )}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Open Ergon ticket ${ticketId}`}
        onClick={() => setOpen(true)}
      >
        {ticketId}
      </button>
      {open ? (
        <ErgonTicketQuickViewDialog
          ticketId={ticketId}
          open={open}
          onOpenChange={setOpen}
          returnFocusRef={openerRef}
        />
      ) : null}
    </>
  );
}

/** Replace ticket ids in a string with pills. */
export function renderErgonTicketSegments(text: string): ReactNode {
  const segments = splitErgonTicketMentions(text);

  if (segments.length === 1 && segments[0]?.kind === "text") return text;

  return segments.map((segment, index) =>
    segment.kind === "ticket" ? (
      <ErgonTicketPill key={`${segment.id}-${index}`} id={segment.id} />
    ) : (
      <span key={`t-${index}`}>{segment.value}</span>
    )
  );
}

/**
 * Walk react-markdown children and pillify plain text only. Callers must not pass this through
 * `code`, `pre`, or `a` so URLs and nested interactive nodes stay untouched.
 */
export function withErgonTicketPills(children: ReactNode): ReactNode {
  return Children.map(children, (child) => {
    if (typeof child === "string") return renderErgonTicketSegments(child);
    if (typeof child === "number") return child;
    if (isValidElement(child)) return child;

    return child;
  });
}
