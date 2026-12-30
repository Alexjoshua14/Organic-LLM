import type { ErgonWorkItem } from "@/lib/schemas/gen-ui";
import type { StageTicket } from "@/lib/jev-stage/ergon-ticket";

import { formatDueDate, formatPlannedDate } from "@/lib/ergon/format";
import { formatRecentCalendarDate } from "@/lib/format/stringFormatting";
import { ChatMessageMarkdown } from "@/components/chat/chat-message-markdown";
import { Chip, minutes } from "@/components/chat/gen-ui/ergon/primitives";

export function TicketDetails({ item, ticket }: { item: ErgonWorkItem; ticket?: StageTicket }) {
  const due = ticket ? ticket.dueDate : item.due;
  const priority = ticket ? ticket.priority : item.priority !== "none" ? item.priority : null;
  const facts = [
    ticket ? ticket.assignee : item.assignee,
    priority,
    due && /^\d{4}-\d\d-\d\d$/.test(due) ? formatDueDate(due) : due,
    item.planned && Number.isFinite(Date.parse(item.planned))
      ? `Planned ${formatPlannedDate(item.planned, item.planned.includes("T"))}`
      : item.planned,
    minutes(item.estMinutes),
  ].filter(Boolean);
  const overview = ticket ? ticket.overview : item.notes;
  const project = ticket ? ticket.project : item.group;
  const url = ticket?.url ?? item.href;

  return (
    <>
      <div className="flex flex-wrap items-center gap-inline-xs text-xs text-muted-foreground">
        {project && <span className="font-medium text-foreground">{project}</span>}
        {ticket?.labels.map((label) => <Chip key={label}>{label}</Chip>)}
        {facts.length > 0 && <span>{facts.join(" · ")}</span>}
      </div>
      {overview && (
        <div className="stage-prose wrap-anywhere">
          <ChatMessageMarkdown content={overview} id={`ergon-${item.id}`} wrapCodeBlocks />
        </div>
      )}
      {ticket?.updatedAt && (
        <p className="text-xs text-muted-foreground">
          Updated {formatRecentCalendarDate(ticket.updatedAt)}
        </p>
      )}
      {!!ticket?.pulls.length && (
        <ul aria-label="Linked pull requests">
          {ticket.pulls.map((href) => (
            <li key={href}>
              <a
                className="organic-focus inline-flex min-h-11 items-center text-sm underline"
                href={href}
                target="_blank"
                rel="noopener noreferrer"
              >
                {href.slice("https://github.com/".length).replace("/pull/", "#")}
              </a>
            </li>
          ))}
        </ul>
      )}
      {url && (
        <a
          className="organic-focus organic-lumen-interactive inline-flex min-h-11 items-center rounded-lg border border-border/60 px-inset-md text-sm"
          href={url}
          rel="noopener noreferrer"
          target="_blank"
        >
          Open in Ergon
        </a>
      )}
    </>
  );
}
