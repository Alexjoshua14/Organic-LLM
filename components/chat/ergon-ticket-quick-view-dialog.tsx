"use client";

import type {
  TicketQuickViewIssue,
  TicketQuickViewPull,
  TicketQuickViewResult,
} from "@/lib/chat/ergon-ticket-quick-view-types";

import { useEffect, useId, useState, type RefObject } from "react";
import { ArrowUpRight, ExternalLink } from "lucide-react";
import { useAuth } from "@clerk/nextjs";

import { OrganicAgentMark } from "@/components/agents/organic-agent-mark";
import { ChatMessageMarkdown } from "@/components/chat/chat-message-markdown";
import { ErgonMark } from "@/components/ergon/ErgonMark";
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

/** Project, then labels, then the remaining facts: one line to scan instead of labelled rows. */
function TicketMeta({ issue }: { issue: TicketQuickViewIssue }) {
  const facts = [
    issue.assignee,
    issue.priority,
    issue.dueDate ? `Due ${issue.dueDate}` : null,
  ].filter(Boolean);

  if (!issue.project && issue.labels.length === 0 && facts.length === 0) return null;

  return (
    <div className="flex flex-wrap items-center gap-inline-xs text-xs text-muted-foreground">
      {issue.project ? <span className="font-medium text-foreground">{issue.project}</span> : null}
      {issue.labels.map((label) => (
        <span key={label} className="rounded-full bg-muted/60 px-inset-sm py-stack-xs text-2xs">
          {label}
        </span>
      ))}
      {facts.length > 0 ? <span>{facts.join(" · ")}</span> : null}
    </div>
  );
}

function PullRow({ pull }: { pull: TicketQuickViewPull }) {
  const label = `#${pull.number}`;
  const meta = pull.verified
    ? [pull.draft ? "Draft" : null, pull.state ?? null].filter(Boolean).join(" · ")
    : "Unverified";

  return (
    <li className="flex min-w-0 items-start justify-between gap-inline-sm rounded-lg bg-background/40 px-inset-sm py-stack-xs">
      <div className="min-w-0 space-y-stack-xs">
        <p className="truncate text-sm font-medium text-foreground">
          {pull.title ?? `${pull.owner}/${pull.repo}${label}`}
        </p>
        <p className="text-2xs text-muted-foreground">
          {pull.owner}/{pull.repo}
          {label}
          {meta ? ` · ${meta}` : ""}
          {!pull.verified ? " · open on GitHub to confirm" : ""}
        </p>
      </div>
      <a
        className="organic-focus organic-lumen-interactive inline-flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
        href={pull.url}
        rel="noopener noreferrer"
        target="_blank"
        aria-label={`Open ${pull.owner}/${pull.repo} pull request ${pull.number} on GitHub`}
      >
        <ExternalLink aria-hidden="true" className="size-3.5" />
      </a>
    </li>
  );
}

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
          <div className="flex items-start gap-inline-sm pe-inset-lg">
            <OrganicAgentMark className="size-11 shrink-0" seed="ergon" state="idle" />
            <div className="min-w-0 space-y-stack-xs">
              <p className="inline-flex items-center gap-inline-xs text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                <ErgonMark className="size-3.5 text-accent" />
                Ergon
              </p>
              <DialogTitle id={titleId} className="wrap-anywhere text-base leading-snug">
                {state.kind === "ready" ? state.issue.title : ticketId}
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground">
                {state.kind === "ready" && state.issue.status
                  ? `${ticketId} · ${state.issue.status}`
                  : ticketId}
              </DialogDescription>
            </div>
          </div>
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
          <div className="space-y-stack-md">
            <TicketMeta issue={state.issue} />

            {state.issue.overview ? (
              <div className="prose prose-sm prose-neutral dark:prose-invert max-w-none wrap-anywhere">
                <ChatMessageMarkdown
                  wrapCodeBlocks
                  content={state.issue.overview}
                  id={`ergon-${ticketId}`}
                />
              </div>
            ) : null}

            {state.pullRequests.length > 0 ? (
              <ul aria-label="Linked pull requests" className="space-y-stack-xs">
                {state.pullRequests.map((pull) => (
                  <PullRow key={`${pull.owner}/${pull.repo}#${pull.number}`} pull={pull} />
                ))}
              </ul>
            ) : null}

            <a
              className="organic-focus organic-lumen-interactive inline-flex min-h-11 w-full items-center justify-center gap-inline-xs rounded-lg border border-border/60 bg-background/50 px-inset-md text-sm font-medium text-foreground hover:text-foreground"
              href={state.issue.openUrl}
              rel="noopener noreferrer"
              target="_blank"
            >
              Open in Ergon
              <ArrowUpRight aria-hidden="true" className="size-3.5" />
            </a>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
