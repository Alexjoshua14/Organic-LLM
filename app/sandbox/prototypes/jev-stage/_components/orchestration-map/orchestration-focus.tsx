"use client";

import type { ExpeditionParty, PartyMember, PartyTraceLine } from "./orchestration-party";

import styles from "./orchestration-map.module.css";

import { cn } from "@/lib/utils";

function TraceKindLabel({ kind }: { kind: PartyTraceLine["kind"] }) {
  switch (kind) {
    case "task":
      return "Task";
    case "message":
      return "Update";
    case "ai":
      return "AI";
    case "handoff":
      return "Handoff";
    case "decision":
      return "Decision";
  }
}

export function OrchestrationFocus({
  party,
  focused,
}: {
  party: ExpeditionParty;
  focused: PartyMember | null;
}) {
  if (party.phase === "empty") {
    return (
      <p className={cn(styles.emptyNote, "text-sm text-muted-foreground")}>
        No specialists or briefs on the field. Ask Organic when you want a party to form — this map
        only shows real Stage agents and live turn traces.
      </p>
    );
  }

  return (
    <>
      <section aria-live="polite" className={styles.focusCard}>
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Focused agent
        </h3>
        {focused ? (
          <>
            <p className="text-base font-semibold text-foreground">{focused.name}</p>
            <p className="text-sm text-muted-foreground">{focused.statusLabel}</p>
            {focused.assignment ? (
              <p className="text-sm text-muted-foreground">
                <strong className="font-medium text-foreground">Assignment. </strong>
                {focused.assignment}
              </p>
            ) : null}
            {focused.result ? (
              <p className="text-sm text-muted-foreground">
                <strong className="font-medium text-foreground">Result. </strong>
                {focused.result}
              </p>
            ) : null}
            {focused.needsInput ? (
              <p className="text-sm text-destructive">
                Waiting on your decision in the Stage card.
              </p>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">Select an agent on the field.</p>
        )}
      </section>

      <section className={styles.traceList}>
        <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          Live traces
        </h3>
        {party.traces.length === 0 ? (
          <p className="text-sm text-muted-foreground">No task, message, or AI updates yet.</p>
        ) : (
          <ul className="m-0 list-none p-0">
            {party.traces.map((trace) => (
              <li key={trace.id} className={styles.traceItem}>
                <span className="text-xs font-semibold tracking-wide text-foreground uppercase">
                  <TraceKindLabel kind={trace.kind} />
                </span>
                <span className="text-sm text-muted-foreground">{trace.text}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
