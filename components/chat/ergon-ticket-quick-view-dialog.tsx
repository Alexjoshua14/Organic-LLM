"use client";

import type {
  TicketQuickViewIssue,
  TicketQuickViewPull,
  TicketQuickViewResult,
} from "@/lib/chat/ergon-ticket-quick-view-types";

import { useEffect, useId, useState } from "react";
import { ArrowUpRight, ExternalLink, ListTodo } from "lucide-react";
import { useAuth } from "@clerk/nextjs";

import { OrganicAgentMark } from "@/components/agents/organic-agent-mark";
import { glass } from "@/components/design-system/primitives";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/third-party/ui/dialog";
import { cn } from "@/lib/utils";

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
};

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  if (!children) return null;

  return (
    <div className="space-y-stack-xs">
      <dt className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd className="text-sm text-foreground wrap-anywhere">{children}</dd>
    </div>
  );
}

function PullRow({ pull }: { pull: TicketQuickViewPull }) {
  const label = `#${pull.number}`;
  const meta = pull.verified
    ? [pull.draft ? "Draft" : null, pull.state ?? null].filter(Boolean).join(" · ")
    : "Unverified";

  return (
    <li className="flex min-w-0 items-start justify-between gap-inline-sm rounded-lg border border-border/50 bg-background/40 px-inset-sm py-stack-xs">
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
        className={cn(
          glass(),
          "max-h-dvh w-full max-w-lg gap-stack-md overflow-y-auto border-border/50 p-inset-md sm:rounded-xl"
        )}
        closeClassName="organic-focus organic-lumen-interactive right-inset-sm top-inset-sm size-9 opacity-80 hover:opacity-100 focus-visible:outline-none"
      >
        <DialogHeader className="space-y-stack-sm text-start">
          <div className="flex items-start gap-inline-sm pe-inset-lg">
            <OrganicAgentMark className="size-11 shrink-0" seed="ergon" state="idle" />
            <div className="min-w-0 space-y-stack-xs">
              <p className="inline-flex items-center gap-inline-xs text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                <ListTodo aria-hidden="true" className="size-3.5 text-accent" />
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
            <dl className="space-y-stack-sm">
              <Field label="Overview">{state.issue.overview}</Field>
              <Field label="Project">{state.issue.project}</Field>
              <Field label="Assignee">{state.issue.assignee}</Field>
              <Field label="Priority">{state.issue.priority}</Field>
              <Field label="Due">{state.issue.dueDate}</Field>
              {state.issue.labels.length > 0 ? (
                <Field label="Labels">
                  <ul className="flex flex-wrap gap-inline-xs">
                    {state.issue.labels.map((label) => (
                      <li
                        key={label}
                        className="rounded-full bg-muted/60 px-inset-sm py-stack-xs font-mono text-2xs text-muted-foreground"
                      >
                        {label}
                      </li>
                    ))}
                  </ul>
                </Field>
              ) : null}
            </dl>

            {state.pullRequests.length > 0 ? (
              <section className="space-y-stack-xs">
                <h3 className="text-2xs font-medium uppercase tracking-wide text-muted-foreground">
                  Linked pull requests
                </h3>
                <ul className="space-y-stack-xs">
                  {state.pullRequests.map((pull) => (
                    <PullRow key={`${pull.owner}/${pull.repo}#${pull.number}`} pull={pull} />
                  ))}
                </ul>
              </section>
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
