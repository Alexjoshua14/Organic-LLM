"use client";

import type { ReactNode } from "react";
import type {
  CacheState,
  CompactionPlan,
  SendCandidate,
  SendPlan,
} from "@/lib/experiments/send-readiness/cache-model";

import { formatUsd } from "@/app/sandbox/experiments/jev-typing/_lib/dashboard";
import { glass } from "@/components/design-system/primitives";
import { formatCompactModelLabel } from "@/lib/llm/auto-model-router";
import { chatModelById } from "@/lib/schemas/chat-models";
import { cn } from "@/lib/utils";

export function modelLabel(modelId: string | null): string {
  if (!modelId) return "—";

  const model = chatModelById(modelId);

  return model ? formatCompactModelLabel(model.name) : modelId;
}

export function formatClock(ms: number): string {
  const total = Math.max(0, Math.round(ms / 1000));

  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

const COLD_REASON: Record<Extract<CacheState, { kind: "cold" }>["reason"], string> = {
  "first-send": "cold · new",
  switch: "cold · switch",
  expired: "cold · expired",
};

export function CacheCell({ state, ttlMs }: { state: CacheState; ttlMs: number }) {
  if (state.kind === "none") return <span className="text-muted-foreground">no cache</span>;
  if (state.kind === "cold")
    return <span className="text-muted-foreground">{COLD_REASON[state.reason]}</span>;

  return (
    <span className="flex items-center gap-inline-sm">
      <span>warm {formatClock(state.expiresInMs)}</span>
      <span className="h-1 w-12 overflow-hidden rounded-full bg-muted/60">
        <span
          className="block h-full rounded-full bg-foreground/70 transition-[width] duration-1000 ease-linear motion-reduce:transition-none"
          style={{ width: `${Math.min(100, (state.expiresInMs / ttlMs) * 100)}%` }}
        />
      </span>
    </span>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-inline-md">
      <span className="text-2xs uppercase tracking-wide text-muted-foreground">{label}</span>
      <span className="min-w-0 truncate text-right font-mono text-xs tabular-nums text-foreground">
        {children}
      </span>
    </div>
  );
}

const REASON_LABEL: Record<SendPlan["reason"], string> = {
  auto: "auto",
  upgrade: "upgrade",
  "stay-warm": "stay warm",
  "cheaper-cold": "cheaper",
};

/**
 * The plan for the next send: Auto's pick, the sticky choice, each candidate's cache state and
 * input cost, and the compaction call with its arithmetic.
 */
export function SendPlanPanel({
  domain,
  ready,
  plan,
  compaction,
  historyNeed,
  ttlFor,
}: {
  domain: string | null;
  ready: boolean;
  plan: SendPlan;
  compaction: CompactionPlan;
  /** Jev's probability that the draft needs the history word for word, when asked. */
  historyNeed: number | null;
  ttlFor: (modelId: string) => number;
}) {
  const candidates: SendCandidate[] = plan.incumbent
    ? [plan.autoPick, plan.incumbent]
    : [plan.autoPick];
  const compactNow = compaction.pays && (historyNeed == null || historyNeed < 0.5);

  return (
    <div
      className={cn(
        glass({ border: "all" }),
        "grid gap-stack-lg rounded-2xl p-inset-md md:grid-cols-2"
      )}
    >
      <div className="flex flex-col gap-stack-sm">
        <Row label="Domain">{domain ?? "—"}</Row>
        <Row label="Auto">{modelLabel(plan.autoPick.modelId)}</Row>
        <Row label="Send">
          {modelLabel(plan.chosen.modelId)} · {REASON_LABEL[plan.reason]}
        </Row>
        <Row label="Wait">{ready ? "0 ms" : "deciding"}</Row>
        <table className="mt-stack-xs w-full table-fixed font-mono text-2xs tabular-nums">
          <tbody>
            {candidates.map((c) => (
              <tr
                key={c.modelId}
                className={cn(
                  "border-t border-border/40",
                  c.modelId === plan.chosen.modelId ? "text-foreground" : "text-muted-foreground"
                )}
              >
                <td className="w-1/3 truncate py-1 pr-2 font-sans text-xs">
                  {modelLabel(c.modelId)}
                </td>
                <td className="py-1 pr-2">
                  <CacheCell state={c.state} ttlMs={ttlFor(c.modelId)} />
                </td>
                <td className="w-20 py-1 text-right">{formatUsd(c.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col gap-stack-sm">
        <Row label="Compact">
          <span className={cn(compactNow ? "text-foreground" : "text-muted-foreground")}>
            {!compaction.candidate
              ? "no · " + (plan.chosen.state.kind === "warm" ? "warm" : "small")
              : compactNow
                ? "before send"
                : compaction.pays
                  ? "no · needs history"
                  : "no · doesn't pay"}
          </span>
        </Row>
        <Row label="Keep">{formatUsd(compaction.keepUsd)}</Row>
        <Row label="Compact $">{formatUsd(compaction.compactUsd)}</Row>
        <Row label="Saves">
          <span
            className={cn(compaction.savingsUsd > 0 ? "text-foreground" : "text-muted-foreground")}
          >
            {formatUsd(Math.abs(compaction.savingsUsd))}
            {compaction.savingsUsd < 0 ? " more" : ""}
          </span>
        </Row>
        <Row label="History">{historyNeed == null ? "—" : `${Math.round(historyNeed * 100)}%`}</Row>
        <Row label="10h rule">{compaction.coa539WouldCompact ? "would compact" : "keep"}</Row>
      </div>
    </div>
  );
}
