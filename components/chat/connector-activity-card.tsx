"use client";

import type { ConnectorActivityEntry } from "@/lib/chat/connector-activity-groups";
import type { ConnectorTicket } from "@/lib/chat/connector-activity";

import { Fragment, useState } from "react";
import { motion, useReducedMotion } from "framer-motion";
import {
  ArrowRight,
  Check,
  Circle,
  CircleDot,
  CircleHelp,
  Pencil,
  TriangleAlert,
} from "lucide-react";

import { CONNECTOR_STATUS_SETTLE_SECONDS } from "./connector-activity-motion";

import ShinyText from "@/components/ShinyText";
import { AgentCardSurface } from "@/components/agents/agent-card-frame";
import { ACTIVITY_TRACE_TRIGGER, ActiveVerb, SourceCount } from "@/components/agents/agent-row";
import { OrganicAgent } from "@/components/agents/organic-agent";
import { ErgonTicketPill } from "@/components/chat/ergon-ticket-pill";
import { ErgonMark } from "@/components/ergon/ErgonMark";
import { useFlipboardNumber } from "@/components/molecules/flipboard/flipboard";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/third-party/ui/collapsible";
import { summarizeConnectorActivity } from "@/lib/chat/connector-activity-summary";
import { cn } from "@/lib/utils";
import "@/styles/ConnectorActivity.css";

const CONNECTOR_ICONS = { ergon: ErgonMark } as const;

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

/** Finished lookups of one kind that ran more than once, keyed by kind. */
function repeatedLookups(entries: ConnectorActivityEntry[]) {
  const kinds = new Map<string, ConnectorActivityEntry[]>();

  for (const entry of entries) {
    if (!entry.tally?.counted) continue;
    kinds.set(entry.tally.kind, [...(kinds.get(entry.tally.kind) ?? []), entry]);
  }

  return new Map([...kinds].filter(([, calls]) => calls.length > 1));
}

function summaryText(entries: ConnectorActivityEntry[]) {
  return summarizeConnectorActivity(entries)
    .flatMap(({ segments }) => segments)
    .map((segment) =>
      segment.kind === "text" ? segment.text : segment.kind === "count" ? segment.value : segment.id
    )
    .join("");
}

function ActivitySteps({
  entries,
  reduceMotion,
}: {
  entries: ConnectorActivityEntry[];
  reduceMotion: boolean | null;
}) {
  const [openKinds, setOpenKinds] = useState<string[]>([]);
  const repeated = repeatedLookups(entries);

  return (
    <ol aria-label="Actions" className="space-y-stack-xs">
      {entries.map((entry) => {
        const { callId, verb, status, summary, ticket, tickets, details, write } = entry;
        const kind = entry.tally?.kind ?? "";
        const calls = repeated.get(kind);
        const expanded = openKinds.includes(kind);
        const foldToggle = calls?.[0] === entry && (
          <button
            aria-expanded={expanded}
            className="organic-focus flex min-h-11 w-full cursor-pointer items-center gap-inline-sm text-start text-sm text-foreground/90"
            type="button"
            onClick={() =>
              setOpenKinds(
                expanded ? openKinds.filter((open) => open !== kind) : [...openKinds, kind]
              )
            }
          >
            <Check aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 wrap-anywhere">
              {summaryText(calls)}{" "}
              <span className="text-xs text-muted-foreground">· {calls.length} lookups</span>
            </span>
            <span className="shrink-0 text-2xs text-muted-foreground underline decoration-dotted underline-offset-4">
              {expanded ? "Show summary" : "Show each"}
            </span>
          </button>
        );

        if (calls && !expanded) {
          return foldToggle ? (
            <li key={callId} className="border-s-2 border-border ps-inset-sm">
              {foldToggle}
            </li>
          ) : null;
        }

        const { label, icon: Icon, ink } = STEP_STATUS[status];
        const pillInSummary = Boolean(ticket && summary.endsWith(ticket.id));
        const live = isLive(status);

        const step = (
          <li
            key={callId}
            className="flex items-start gap-inline-sm border-s-2 border-border py-stack-xs ps-inset-sm text-sm"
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

        return foldToggle ? (
          <Fragment key={callId}>
            <li className="border-s-2 border-border ps-inset-sm">{foldToggle}</li>
            {step}
          </Fragment>
        ) : (
          step
        );
      })}
    </ol>
  );
}

/** The hidden final number holds the width and is what screen readers get, so nothing reflows. */
function SummaryCount({ value, durationMs }: { value: number; durationMs: number }) {
  const shown = useFlipboardNumber(value, durationMs, "increment");

  return (
    <span className="inline-grid tabular-nums">
      <span className="col-start-1 row-start-1 opacity-0">{value}</span>
      <span
        aria-hidden="true"
        className="col-start-1 row-start-1 select-none text-end"
        data-summary-count
      >
        {shown}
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
  const beat = reduceMotion ? 0 : CONNECTOR_STATUS_SETTLE_SECONDS;
  const clauses = summarizeConnectorActivity(entries);

  return (
    <p className="wrap-anywhere text-sm leading-snug text-foreground/90" data-connector-summary>
      {clauses.map(({ id, status, write, segments }, index) => (
        <Fragment key={id}>
          {index > 0 && ", "}
          <span
            className={cn(
              write && "font-medium text-foreground",
              status === "failed" && "text-destructive"
            )}
            data-clause-status={status}
          >
            {write && (
              <Pencil
                aria-hidden="true"
                className="me-inline-xs inline size-3.5 text-muted-foreground"
              />
            )}
            {segments.map((segment, position) =>
              segment.kind === "count" ? (
                <SummaryCount key={position} durationMs={beat * 3 * 1000} value={segment.value} />
              ) : segment.kind === "ticket" ? (
                <TicketMention key={position} ticket={segment} />
              ) : (
                segment.text
              )
            )}
          </span>
        </Fragment>
      ))}
      {current && (
        <>
          {clauses.length > 0 && <span className="text-muted-foreground"> · </span>}
          <span className="text-muted-foreground">{current.summary}</span>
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

  const beat = reduceMotion ? 0 : CONNECTOR_STATUS_SETTLE_SECONDS;
  const actions = entries.length === 1 ? "action" : "actions";

  return (
    <Collapsible
      className="not-prose w-full max-w-lg min-w-0"
      data-connector={connector.id}
      data-has-writes={hasWrites}
      open={open}
      onOpenChange={setOpen}
    >
      <AgentCardSurface className="flex w-full flex-col gap-stack-sm p-inset-sm">
        <div className="flex items-center gap-inline-md">
          <OrganicAgent
            material="hero"
            className="size-16 shrink-0"
            seed={connector.id}
            state={liveEntries.length ? "working" : failedCount ? "blocked" : "complete"}
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-inline-sm gap-y-stack-xs text-xs">
              <span className="text-muted-foreground">Organic Agent</span>
              <ArrowRight aria-hidden="true" className="size-3 text-muted-foreground/80" />
              <span className="inline-flex items-center gap-inline-xs font-medium text-foreground">
                {AppIcon && <AppIcon aria-hidden="true" className="size-3.5 text-accent" />}
                {connector.name}
              </span>
            </div>
            <div
              aria-hidden="true"
              className={cn(
                "flex flex-wrap items-baseline gap-x-inline-xs text-sm",
                liveEntries.length ? "font-medium" : "text-muted-foreground"
              )}
            >
              {liveEntries.length && !reduceMotion ? (
                <ActiveVerb verb={current.verb} />
              ) : (
                <span className={cn(failedCount > 0 && !liveEntries.length && "text-destructive")}>
                  {liveEntries.length ? current.verb : groupStatus}
                </span>
              )}
              {showSeparateFailureCount && (
                <span className="font-normal text-destructive">· {failedCount} failed</span>
              )}
            </div>
            <span className="sr-only" role="status">
              {connector.name}. {groupStatus}. {current.summary}
              {entries.length > 1 && ` ${entries.length} actions.`}
              {showSeparateFailureCount && ` ${failedCount} failed.`}
            </span>
          </div>
          {hasDetails && (
            <CollapsibleTrigger
              aria-label={`${entries.length} ${actions} · Activity trace for ${connector.name}`}
              className={ACTIVITY_TRACE_TRIGGER}
              type="button"
            >
              <SourceCount beat={beat} count={entries.length} /> {actions}
            </CollapsibleTrigger>
          )}
        </div>
        {!open && (
          <div className="cursor-auto select-text">
            <ActivitySummary
              current={liveEntries.length ? current : undefined}
              entries={entries}
              reduceMotion={reduceMotion}
            />
          </div>
        )}
        <CollapsibleContent>
          <div
            aria-label={`${connector.name} activity trace`}
            className="organic-focus max-h-56 cursor-auto select-text overflow-y-auto overscroll-contain"
            role="region"
            // Keyboard users need focus here to scroll the capped trace.
            // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
            tabIndex={0}
          >
            <ActivitySteps entries={entries} reduceMotion={reduceMotion} />
          </div>
        </CollapsibleContent>
      </AgentCardSurface>
    </Collapsible>
  );
}
