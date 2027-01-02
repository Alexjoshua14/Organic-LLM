"use client";

import type {
  TicketQuickViewIssue,
  TicketQuickViewPull,
  TicketQuickViewResult,
} from "@/lib/chat/ergon-ticket-quick-view-types";

import { useEffect, useId, useState, type RefObject } from "react";
import { useAuth } from "@clerk/nextjs";

import {
  ERGON_TICKET_DETAIL,
  ERGON_TICKET_TITLE,
  ErgonTicketBody,
  ErgonTicketHeading,
  ticketDetail,
} from "@/components/chat/ergon-ticket-details";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/third-party/ui/dialog";

type LoadState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; issue: TicketQuickViewIssue; pullRequests: TicketQuickViewPull[] }
  | { kind: "empty" }
  | {
      kind: "problem";
      code: Exclude<Extract<TicketQuickViewResult, { ok: false }>["code"], never>;
      message: string;
    };

type ErgonTicketQuickViewDialogProps = {
  ticketId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * Element that opened the dialog. There is no Radix `Trigger`, so without it focus falls to
   * the page body on Escape or close instead of returning to the pill.
   */
  returnFocusRef?: RefObject<HTMLElement | null>;
};

export function ErgonTicketQuickViewDialog({
  ticketId,
  open,
  onOpenChange,
  returnFocusRef,
}: ErgonTicketQuickViewDialogProps) {
  const { userId } = useAuth();
  const titleId = useId();
  const [state, setState] = useState<LoadState>({ kind: "idle" });

  useEffect(() => {
    if (!open) {
      setState({ kind: "idle" });

      return;
    }

    if (!userId) {
      setState({
        kind: "problem",
        code: "unauthorized",
        message: "Sign in to view Ergon tickets.",
      });

      return;
    }

    const controller = new AbortController();

    setState({ kind: "loading" });

    void fetch("/api/ergon/ticket-quick-view", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: ticketId }),
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as TicketQuickViewResult | null;

        if (controller.signal.aborted) return;

        if (!body || typeof body !== "object") {
          setState({
            kind: "problem",
            code: "error",
            message: "Couldn’t load this ticket from Ergon.",
          });

          return;
        }

        if (!body.ok) {
          setState({ kind: "problem", code: body.code, message: body.message });

          return;
        }

        if (!body.issue.title && !body.issue.overview) {
          setState({ kind: "empty" });

          return;
        }

        setState({ kind: "ready", issue: body.issue, pullRequests: body.pullRequests });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setState({
            kind: "problem",
            code: "error",
            message: "Couldn’t load this ticket from Ergon.",
          });
        }
      });

    return () => controller.abort();
  }, [open, ticketId, userId]);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        aria-labelledby={titleId}
        onCloseAutoFocus={(event) => {
          const opener = returnFocusRef?.current;

          if (!opener?.isConnected) return;
          event.preventDefault();
          opener.focus({ preventScroll: true });
        }}
        // A ticket is text to read, so it sits on the solid theme surface, not glass over the scrim.
        className="max-h-dvh w-full max-w-lg gap-stack-md overflow-y-auto border-border/50 p-inset-md sm:rounded-xl"
        overlayClassName="bg-black/25 backdrop-blur-sm dark:bg-black/60"
        closeClassName="organic-focus organic-lumen-interactive right-inset-sm top-inset-sm inline-flex size-9 items-center justify-center opacity-80 hover:opacity-100 focus-visible:outline-none"
      >
        <DialogHeader className="space-y-stack-sm text-start">
          <ErgonTicketHeading
            title={
              <DialogTitle id={titleId} className={ERGON_TICKET_TITLE}>
                {state.kind === "ready" ? state.issue.title : ticketId}
              </DialogTitle>
            }
            detail={
              <DialogDescription className={ERGON_TICKET_DETAIL}>
                {state.kind === "ready" ? ticketDetail(state.issue) : ticketId}
              </DialogDescription>
            }
          />
        </DialogHeader>

        {state.kind === "loading" || state.kind === "idle" ? (
          <p className="text-sm text-muted-foreground" role="status">
            Loading ticket…
          </p>
        ) : null}

        {state.kind === "problem" ? (
          <p
            className="rounded-lg border border-border/50 bg-background/50 px-inset-sm py-stack-sm text-sm text-muted-foreground"
            role="status"
          >
            {state.message}
          </p>
        ) : null}

        {state.kind === "empty" ? (
          <p className="text-sm text-muted-foreground" role="status">
            Ergon returned this ticket without details.
          </p>
        ) : null}

        {state.kind === "ready" ? (
          <ErgonTicketBody issue={state.issue} pullRequests={state.pullRequests} />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
