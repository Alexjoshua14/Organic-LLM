"use client";

import type {
  TicketQuickViewIssue,
  TicketQuickViewPull,
} from "@/lib/chat/ergon-ticket-quick-view-types";

import { ArrowUpRight, ExternalLink } from "lucide-react";
import { type ReactNode } from "react";

import { OrganicAgent } from "@/components/agents/organic-agent";
import { ChatMessageMarkdown } from "@/components/chat/chat-message-markdown";
import { ErgonMark } from "@/components/ergon/ErgonMark";

export const ERGON_TICKET_TITLE = "wrap-anywhere text-base leading-snug";
export const ERGON_TICKET_DETAIL = "text-xs text-muted-foreground";

export function ticketDetail(issue: TicketQuickViewIssue): string {
  return issue.status ? `${issue.id} · ${issue.status}` : issue.id;
}

type ErgonTicketHeadingProps = {
  /** The host's own title element: a dialog, a drawer and a panel each name themselves. */
  title: ReactNode;
  detail: ReactNode;
};

export function ErgonTicketHeading({ title, detail }: ErgonTicketHeadingProps) {
  return (
    <div className="flex items-start gap-inline-sm pe-inset-lg">
      <OrganicAgent material="hero" className="size-11 shrink-0" seed="ergon" state="idle" />
      <div className="min-w-0 space-y-stack-xs">
        <p className="inline-flex items-center gap-inline-xs text-2xs font-medium uppercase tracking-wide text-muted-foreground">
          <ErgonMark className="size-3.5 text-accent" />
          Ergon
        </p>
        {title}
        {detail}
      </div>
    </div>
  );
}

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

type ErgonTicketBodyProps = {
  issue: TicketQuickViewIssue;
  pullRequests: TicketQuickViewPull[];
};

/** Everything below a ticket's heading, wherever the ticket is shown. */
export function ErgonTicketBody({ issue, pullRequests }: ErgonTicketBodyProps) {
  return (
    <div className="space-y-stack-md">
      <TicketMeta issue={issue} />

      {issue.overview ? (
        <div className="prose prose-sm prose-neutral dark:prose-invert max-w-none wrap-anywhere">
          <ChatMessageMarkdown wrapCodeBlocks content={issue.overview} id={`ergon-${issue.id}`} />
        </div>
      ) : null}

      {pullRequests.length > 0 ? (
        <ul aria-label="Linked pull requests" className="space-y-stack-xs">
          {pullRequests.map((pull) => (
            <PullRow key={`${pull.owner}/${pull.repo}#${pull.number}`} pull={pull} />
          ))}
        </ul>
      ) : null}

      <a
        className="organic-focus organic-lumen-interactive inline-flex min-h-11 w-full items-center justify-center gap-inline-xs rounded-lg border border-border/60 bg-background/50 px-inset-md text-sm font-medium text-foreground hover:text-foreground"
        href={issue.openUrl}
        rel="noopener noreferrer"
        target="_blank"
      >
        Open in Ergon
        <ArrowUpRight aria-hidden="true" className="size-3.5" />
      </a>
    </div>
  );
}
