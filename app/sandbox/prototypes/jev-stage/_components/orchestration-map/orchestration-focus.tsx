"use client";

import type { ExpeditionParty, PartyMember } from "./orchestration-party";

import {
  ArrowRightLeft,
  CircleCheck,
  CircleDot,
  ListChecks,
  MessageCircle,
  Sparkles,
} from "lucide-react";

import { MAX_FIELD_AGENTS } from "./expedition-layout";
import styles from "./orchestration-map.module.css";

import { OrganicAgentMark } from "@/components/agents/organic-agent-mark";
import { cn } from "@/lib/utils";

const traces = {
  task: { Icon: ListChecks, label: "Task" },
  ai: { Icon: Sparkles, label: "AI" },
  handoff: { Icon: ArrowRightLeft, label: "Handoff" },
  decision: { Icon: CircleDot, label: "Decision" },
  message: { Icon: MessageCircle, label: "Update" },
};

export function OrchestrationFocus({
  party,
  focused,
  onFocus,
  onReview,
}: {
  party: ExpeditionParty;
  focused: PartyMember | null;
  onFocus: (id: string) => void;
  onReview: () => void;
}) {
  return (
    <>
      {party.members.length > MAX_FIELD_AGENTS && (
        <nav
          aria-label="Expedition agents"
          className="flex shrink-0 gap-inline-sm overflow-x-auto p-1"
        >
          {party.members.map((member) => (
            <button
              key={member.id}
              type="button"
              aria-pressed={member.id === focused?.id}
              className="organic-focus organic-lumen-interactive inline-flex min-h-11 max-w-full shrink-0 cursor-pointer items-center gap-inline-sm rounded-xl border border-border px-inset-md text-sm text-muted-foreground aria-pressed:border-foreground/30 aria-pressed:text-foreground"
              onClick={() => onFocus(member.id)}
            >
              {member.id === focused?.id && (
                <CircleCheck size={16} aria-hidden className="shrink-0" />
              )}
              <span className="truncate">{member.name}</span>
            </button>
          ))}
        </nav>
      )}
      {focused && (
        <section className={styles.focusCard}>
          <div className="flex items-center gap-inline-md">
            <OrganicAgentMark state={focused.markState} seed={focused.seed} className="size-12" />
            <div className="min-w-0">
              <h3 className="m-0 text-xl font-medium tracking-tight text-foreground">
                {focused.name}
              </h3>
              <p className="m-0 flex items-center gap-inline-sm text-sm text-muted-foreground">
                <span
                  aria-hidden
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    focused.markState === "working"
                      ? "bg-accent"
                      : focused.markState === "blocked"
                        ? "bg-destructive"
                        : "bg-muted-foreground/50"
                  )}
                />
                {focused.statusLabel}
              </p>
            </div>
          </div>
          {focused.assignment && (
            <p className="m-0 mt-2 text-base leading-relaxed">{focused.assignment}</p>
          )}
          {focused.result && (
            <div className="space-y-stack-xs pt-stack-sm">
              <h4 className={styles.kicker}>Result</h4>
              <p className="m-0 text-sm leading-relaxed">{focused.result}</p>
            </div>
          )}
          {focused.needsInput && (
            <button
              type="button"
              className="organic-focus organic-lumen-interactive mt-2 min-h-11 justify-self-start rounded-xl border border-border px-inset-lg text-sm font-medium"
              onClick={onReview}
            >
              Review on Stage
            </button>
          )}
        </section>
      )}
      {party.traces.length ? (
        <section className="space-y-stack-md">
          <h3 className={styles.kicker}>
            {party.phase === "active" ? "Live activity" : "Recent activity"}
          </h3>
          <ol className="m-0 list-none p-0">
            {[...party.traces].reverse().map((trace, index) => {
              const { Icon, label } = traces[trace.kind];

              return (
                <li key={trace.id} className={styles.traceItem}>
                  <Icon
                    size={16}
                    aria-label={label}
                    className="mt-1 shrink-0 text-muted-foreground"
                  />
                  <span
                    className={cn("text-sm leading-relaxed", index > 0 && "text-muted-foreground")}
                  >
                    {trace.text}
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      ) : (
        <p className="text-sm leading-relaxed text-muted-foreground">
          {party.phase === "empty"
            ? "Ask Organic to bring in a specialist. Their assignment, handoffs and results will appear here."
            : "Waiting for the first update."}
        </p>
      )}
    </>
  );
}
