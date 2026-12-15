"use client";

import type { ConnectorActivityEntry } from "@/lib/chat/connector-activity-groups";
import type { ConnectorTicket } from "@/lib/chat/connector-activity";

import { useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Circle,
  CircleDot,
  CircleHelp,
  ListTodo,
  Pencil,
  TriangleAlert,
} from "lucide-react";

import { CONNECTOR_STATUS_SETTLE_SECONDS } from "./connector-activity-motion";

import ShinyText from "@/components/ShinyText";
import { OrganicAgentMark } from "@/components/agents/organic-agent-mark";
import { glass } from "@/components/design-system/primitives";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/third-party/ui/collapsible";
import { cn } from "@/lib/utils";
import "@/styles/ConnectorActivity.css";

const PREVIEW_STEPS = 3;
const CONNECTOR_ICONS = { ergon: ListTodo } as const;
/** A connector's colour inks its agent's dots, so the blob itself is the entity. */
const CONNECTOR_DOTS = { ergon: "text-accent" } as const;

const STEP_STATUS = {
  preparing: { label: "Preparing", icon: Circle, ink: "text-muted-foreground" },
  running: { label: "Running", icon: CircleDot, ink: "text-accent" },
  done: { label: "Done", icon: Check, ink: "text-muted-foreground" },
  failed: { label: "Failed", icon: TriangleAlert, ink: "text-destructive" },
  unconfirmed: { label: "Not confirmed", icon: CircleHelp, ink: "text-muted-foreground" },
};

function isLive(status: ConnectorActivityEntry["status"]) {
  return status === "preparing" || status === "running";
}

function TicketLink({ ticket }: { ticket: ConnectorTicket }) {
  if (!ticket.url) return <span className="font-medium">{ticket.id}</span>;

  return (
    <a
      className="organic-focus inline rounded-sm font-medium text-foreground underline decoration-border underline-offset-2 hover:decoration-current"
      href={ticket.url}
      rel="noopener noreferrer"
      target="_blank"
    >
      {ticket.id}
      <ArrowUpRight aria-hidden="true" className="ms-0.5 inline size-3 align-text-bottom" />
    </a>
  );
}

function ActivitySteps({
  entries,
  expanded = false,
  reduceMotion,
}: {
  entries: ConnectorActivityEntry[];
  expanded?: boolean;
  reduceMotion: boolean | null;
}) {
  return (
    <ol className="space-y-stack-xs">
      {entries.map(({ callId, verb, status, summary, ticket, tickets, details, write }) => {
        const { label, icon: Icon, ink } = STEP_STATUS[status];
        const linkInSummary = ticket?.url && summary.endsWith(ticket.id);
        const live = isLive(status);

        return (
          <li
            key={callId}
            className={cn(
              "flex items-start gap-inline-sm border-s-2 border-border py-1 ps-inset-sm text-sm"
            )}
            data-action-status={status}
          >
            <Icon
              aria-hidden="true"
              className={cn(
                "mt-0.5 size-4 shrink-0",
                ink,
                status === "running" && "motion-safe:animate-pulse"
              )}
            />
            <div className="min-w-0 flex-1">
              <motion.div
                key={`${verb}-${status}`}
                animate={{ opacity: 1 }}
                className={cn("wrap-anywhere leading-snug", write && "font-semibold")}
                initial={!live || reduceMotion ? false : { opacity: 0.65 }}
                transition={{ duration: CONNECTOR_STATUS_SETTLE_SECONDS, ease: "easeOut" }}
              >
                <span className="sr-only">{label}. </span>
                {live ? (
                  <ShinyText as="span" className="connector-activity-shimmer" text={summary} />
                ) : linkInSummary && ticket ? (
                  <>
                    {summary.slice(0, -ticket.id.length)}
                    <TicketLink ticket={ticket} />
                  </>
                ) : (
                  summary
                )}
              </motion.div>
              {expanded && (details.length > 0 || tickets.length > 0) && (
                <div className="mt-stack-xs space-y-stack-xs wrap-anywhere text-xs text-muted-foreground">
                  {details.map((detail, index) => (
                    <p key={index}>{detail}</p>
                  ))}
                  {tickets.length > 0 && (
                    <ul className="space-y-stack-xs">
                      {tickets.map((issue, index) => (
                        <li key={`${issue.id}-${index}`}>
                          <TicketLink ticket={issue} />
                          {issue.title && <span> · {issue.title}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
            {write && (
              <Pencil
                aria-hidden="true"
                className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

export function ConnectorActivityCard({
  entries,
}: {
  entries: [ConnectorActivityEntry, ...ConnectorActivityEntry[]];
}) {
  const [open, setOpen] = useState(false);
  const reduceMotion = useReducedMotion();
  const { connector } = entries[0];
  const AppIcon = Object.hasOwn(CONNECTOR_ICONS, connector.id)
    ? CONNECTOR_ICONS[connector.id as keyof typeof CONNECTOR_ICONS]
    : null;
  const liveEntries = entries.filter(({ status }) => isLive(status));
  const failedCount = entries.filter(({ status }) => status === "failed").length;
  const current =
    liveEntries.findLast(({ status }) => status === "running") ??
    liveEntries.at(-1) ??
    entries.at(-1)!;
  const hasWrites = entries.some(({ write }) => write);
  const hasDetails =
    entries.length > PREVIEW_STEPS ||
    entries.some(({ details, tickets }) => details.length || tickets.length);
  // Keep room for the current live actions even when a later parallel call settles first.
  const previewIds = new Set(
    [...entries.filter(({ status }) => !isLive(status)), ...liveEntries]
      .slice(-PREVIEW_STEPS)
      .map(({ callId }) => callId)
  );
  const preview = entries.filter(({ callId }) => previewIds.has(callId));
  const status = STEP_STATUS[current.status].label;
  const showSeparateFailureCount = liveEntries.length > 0 && failedCount > 0;
  const groupStatus =
    !liveEntries.length && failedCount > 0
      ? entries.length === 1
        ? "Failed"
        : `${failedCount} failed`
      : status;

  return (
    <Collapsible
      className={cn(
        glass(),
        "not-prose w-full max-w-lg min-w-0 space-y-stack-sm rounded-xl p-inset-md"
      )}
      data-connector={connector.id}
      data-has-writes={hasWrites}
      open={open}
      onOpenChange={setOpen}
    >
      <div className="flex items-center gap-inline-sm">
        <OrganicAgentMark
          className="size-14"
          dotClassName={
            Object.hasOwn(CONNECTOR_DOTS, connector.id)
              ? CONNECTOR_DOTS[connector.id as keyof typeof CONNECTOR_DOTS]
              : undefined
          }
          seed={connector.id}
          state={liveEntries.length ? "working" : failedCount ? "blocked" : "idle"}
        />
        <div className="flex min-w-0 flex-1 flex-col items-start gap-stack-xs">
          <div className="flex flex-wrap items-center gap-x-inline-sm gap-y-stack-xs text-xs font-medium">
            <span className="text-muted-foreground">Organic Agent</span>
            <ArrowRight aria-hidden="true" className="size-3 text-muted-foreground" />
            <span className="inline-flex items-center gap-inline-sm font-semibold text-foreground">
              {AppIcon && <AppIcon aria-hidden="true" className="size-3.5 text-accent" />}
              {connector.name}
            </span>
          </div>
          <div aria-hidden="true" className="text-xs text-muted-foreground">
            <span className={cn(failedCount > 0 && !liveEntries.length && "text-destructive")}>
              {groupStatus}
            </span>
            {entries.length > 1 && <span> · {entries.length} actions</span>}
            {showSeparateFailureCount && (
              <span className="text-destructive"> · {failedCount} failed</span>
            )}
          </div>
          <span className="sr-only" role="status">
            {connector.name}. {groupStatus}. {current.summary}
            {entries.length > 1 && ` ${entries.length} actions.`}
            {showSeparateFailureCount && ` ${failedCount} failed.`}
          </span>
        </div>
        {hasDetails && (
          <CollapsibleTrigger className="organic-focus flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-md px-inset-sm text-xs text-muted-foreground hover:text-foreground">
            Details
            <ChevronDown aria-hidden="true" className={cn("size-3.5", open && "rotate-180")} />
          </CollapsibleTrigger>
        )}
      </div>
      {!open && <ActivitySteps entries={preview} reduceMotion={reduceMotion} />}
      <CollapsibleContent>
        <ActivitySteps entries={entries} expanded reduceMotion={reduceMotion} />
      </CollapsibleContent>
    </Collapsible>
  );
}
