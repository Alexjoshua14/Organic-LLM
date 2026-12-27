"use client";

import type { ConnectorActivityEntry } from "@/lib/chat/connector-activity-groups";
import type { ConnectorTicket } from "@/lib/chat/connector-activity";

import { Fragment, useEffect, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight,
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
import { ErgonTicketPill } from "@/components/chat/ergon-ticket-pill";
import { glass } from "@/components/design-system/primitives";
import { Flipboard } from "@/components/molecules/flipboard/flipboard";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/third-party/ui/collapsible";
import { summarizeConnectorActivity } from "@/lib/chat/connector-activity-summary";
import { cn } from "@/lib/utils";
import "@/styles/ConnectorActivity.css";

const CONNECTOR_ICONS = { ergon: ListTodo } as const;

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

function TicketMention({ ticket }: { ticket: ConnectorTicket }) {
  return <ErgonTicketPill id={ticket.id} />;
}

function ActivitySteps({
  entries,
  reduceMotion,
}: {
  entries: ConnectorActivityEntry[];
  reduceMotion: boolean | null;
}) {
  return (
    <ol className="space-y-stack-xs">
      {entries.map(({ callId, verb, status, summary, ticket, tickets, details, write }) => {
        const { label, icon: Icon, ink } = STEP_STATUS[status];
        const pillInSummary = Boolean(ticket && summary.endsWith(ticket.id));
        const live = isLive(status);

        return (
          <li
            key={callId}
            className={cn(
              "flex items-start gap-inline-sm border-s-2 border-border py-stack-xs ps-inset-sm text-sm"
            )}
            data-action-status={status}
          >
            <Icon
              aria-hidden="true"
              className={cn(
                "mt-stack-xs size-4 shrink-0",
                ink,
                status === "running" && "motion-safe:animate-pulse"
              )}
            />
            <div className="min-w-0 flex-1 space-y-stack-xs">
              <motion.div
                key={`${verb}-${status}`}
                animate={{ opacity: 1 }}
                className={cn(
                  "wrap-anywhere leading-snug text-foreground/90",
                  write && "font-semibold text-foreground"
                )}
                initial={!live || reduceMotion ? false : { opacity: 0.65 }}
                transition={{ duration: CONNECTOR_STATUS_SETTLE_SECONDS, ease: "easeOut" }}
              >
                <span className="sr-only">{label}. </span>
                {live ? (
                  <ShinyText as="span" className="connector-activity-shimmer" text={summary} />
                ) : pillInSummary && ticket ? (
                  <>
                    <span className="text-muted-foreground">
                      {summary.slice(0, -ticket.id.length)}
                    </span>
                    <TicketMention ticket={ticket} />
                  </>
                ) : (
                  summary
                )}
              </motion.div>
              {(details.length > 0 || tickets.length > 0) && (
                <div className="space-y-stack-xs wrap-anywhere text-xs text-muted-foreground">
                  {details.map((detail, index) => (
                    <p key={index} className="text-xs leading-snug">
                      {detail}
                    </p>
                  ))}
                  {tickets.length > 0 && (
                    <ul className="space-y-stack-xs">
                      {tickets.map((issue, index) => (
                        <li
                          key={`${issue.id}-${index}`}
                          className="flex flex-wrap items-baseline gap-inline-xs leading-snug"
                        >
                          <TicketMention ticket={issue} />
                          {issue.title ? (
                            <span className="text-muted-foreground">· {issue.title}</span>
                          ) : null}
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
                className="mt-stack-xs size-3.5 shrink-0 text-muted-foreground"
              />
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** The hidden final number holds the width and is what screen readers get, so nothing reflows. */
function SummaryCount({ value, countUp }: { value: number; countUp: boolean }) {
  return (
    <span className="inline-grid tabular-nums">
      <span className="col-start-1 row-start-1 opacity-0">{value}</span>
      <span
        aria-hidden="true"
        className="col-start-1 row-start-1 select-none text-end"
        data-summary-count
      >
        <Flipboard
          inline
          durationMs={countUp ? undefined : 0}
          startNumber={0}
          targetNumber={value}
        />
      </span>
    </span>
  );
}

/** Everything the connector has done so far as one sentence, then what it is doing now. */
function ActivitySummary({
  entries,
  current,
  reduceMotion,
}: {
  entries: ConnectorActivityEntry[];
  current?: ConnectorActivityEntry;
  reduceMotion: boolean | null;
}) {
  // Counts already settled when the card appears, as in a reopened chat, do not replay.
  const [mounted, setMounted] = useState(false);

  useEffect(() => setMounted(true), []);

  const animate = mounted && !reduceMotion;
  const clauses = summarizeConnectorActivity(entries);

  return (
    <p className="wrap-anywhere text-sm leading-snug text-foreground/90" data-connector-summary>
      {clauses.map(({ id, status, write, segments }, index) => (
        <Fragment key={id}>
          {index > 0 && ", "}
          <motion.span
            animate={{ opacity: 1 }}
            className={cn(
              write && "font-semibold text-foreground",
              status === "failed" && "text-destructive"
            )}
            data-clause-status={status}
            initial={animate ? { opacity: 0.65 } : false}
            transition={{ duration: CONNECTOR_STATUS_SETTLE_SECONDS, ease: "easeOut" }}
          >
            {write && (
              <Pencil
                aria-hidden="true"
                className="me-inline-xs inline size-3.5 text-muted-foreground"
              />
            )}
            {segments.map((segment, position) =>
              segment.kind === "count" ? (
                <SummaryCount key={position} countUp={animate} value={segment.value} />
              ) : segment.kind === "ticket" ? (
                <TicketMention key={position} ticket={segment} />
              ) : (
                segment.text
              )
            )}
          </motion.span>
        </Fragment>
      ))}
      {current && (
        <>
          {clauses.length > 0 && <span className="text-muted-foreground"> · </span>}
          <ShinyText as="span" className="connector-activity-shimmer" text={current.summary} />
        </>
      )}
    </p>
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
    entries.length > 1 || entries.some(({ details, tickets }) => details.length || tickets.length);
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
        "not-prose flex w-full max-w-lg min-w-0 flex-col gap-stack-sm rounded-xl p-inset-md"
      )}
      data-connector={connector.id}
      data-has-writes={hasWrites}
      open={open}
      onOpenChange={setOpen}
    >
      <div className="flex items-center gap-inline-md">
        <OrganicAgentMark
          className="size-12 shrink-0"
          seed={connector.id}
          state={liveEntries.length ? "working" : failedCount ? "blocked" : "idle"}
        />
        <div className="flex min-w-0 flex-1 flex-col items-start gap-stack-xs">
          <div className="flex flex-wrap items-center gap-x-inline-sm gap-y-stack-xs text-xs">
            <span className="font-medium text-muted-foreground">Organic Agent</span>
            <ArrowRight aria-hidden="true" className="size-3 text-muted-foreground/80" />
            <span className="inline-flex items-center gap-inline-xs font-semibold text-foreground">
              {AppIcon && <AppIcon aria-hidden="true" className="size-3.5 text-accent" />}
              {connector.name}
            </span>
          </div>
          <div aria-hidden="true" className="text-xs leading-snug text-muted-foreground">
            <span
              className={cn(
                "font-medium text-foreground/80",
                failedCount > 0 && !liveEntries.length && "text-destructive"
              )}
            >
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
          <CollapsibleTrigger className="organic-focus organic-lumen-interactive flex min-h-11 shrink-0 cursor-pointer items-center gap-inline-xs rounded-md px-inset-sm text-xs text-muted-foreground hover:text-foreground">
            Details
            <ChevronDown aria-hidden="true" className={cn("size-3.5", open && "rotate-180")} />
          </CollapsibleTrigger>
        )}
      </div>
      {!open && (
        <ActivitySummary
          current={liveEntries.length ? current : undefined}
          entries={entries}
          reduceMotion={reduceMotion}
        />
      )}
      <CollapsibleContent className="space-y-stack-sm">
        <ActivitySteps entries={entries} reduceMotion={reduceMotion} />
      </CollapsibleContent>
    </Collapsible>
  );
}
