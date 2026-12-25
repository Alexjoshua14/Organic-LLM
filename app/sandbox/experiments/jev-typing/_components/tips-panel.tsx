"use client";

import type { TipEngine } from "@/lib/experiments/jev-typing/tips/engine";
import type { TipId } from "@/lib/experiments/jev-typing/tips/types";

import { useTipState } from "../_lib/use-tip-engine";
import { formatMs, formatUsd } from "../_lib/dashboard";

import { glass } from "@/components/design-system/primitives";
import { Switch } from "@/components/third-party/ui/switch";
import { TIP_MODULES, TIP_PRIORITY } from "@/lib/experiments/jev-typing/tips/modules";
import { cn } from "@/lib/utils";

/** The owner's per-session ceiling for tip calls. */
export const TIP_SESSION_BUDGET_USD = 0.001;

const COLUMNS = ["asks", "shows", "accepts", "dismisses", "ignores", "late"] as const;
const COLUMN_LABEL: Record<(typeof COLUMNS)[number], string> = {
  asks: "ask",
  shows: "show",
  accepts: "yes",
  dismisses: "x",
  ignores: "ign",
  late: "late",
};

/**
 * Per-tip toggles and outcomes: how often each tip is asked, shown, accepted, dismissed or
 * ignored, its last confidence and latency, and its cost against the session budget.
 */
export function TipsPanel({
  engine,
  enabled,
  onToggle,
}: {
  engine: TipEngine;
  enabled: ReadonlySet<TipId>;
  onToggle: (id: TipId, on: boolean) => void;
}) {
  const state = useTipState(engine);
  const budgetShare = Math.min(1, state.totalCostUsd / TIP_SESSION_BUDGET_USD);

  return (
    <div
      className={cn(glass({ border: "all" }), "flex flex-col gap-stack-sm rounded-2xl p-inset-md")}
    >
      <div className="overflow-x-auto">
        <table className="w-full table-fixed font-mono text-2xs tabular-nums">
          <thead className="text-muted-foreground">
            <tr className="text-left">
              <th className="w-14 py-1 pr-2 font-normal" />
              <th className="w-32 py-1 pr-2 font-normal">Tip</th>
              {COLUMNS.map((column) => (
                <th key={column} className="py-1 pr-2 text-right font-normal">
                  {COLUMN_LABEL[column]}
                </th>
              ))}
              <th className="py-1 pr-2 text-right font-normal">conf</th>
              <th className="py-1 pr-2 text-right font-normal">ms</th>
              <th className="w-20 py-1 text-right font-normal">$</th>
            </tr>
          </thead>
          <tbody>
            {TIP_PRIORITY.map((id) => {
              const stats = state.stats[id];
              const tip = TIP_MODULES[id];
              const dismissed = state.dismissed.includes(id);
              const active = state.asking === id || state.shown?.id === id;

              return (
                <tr
                  key={id}
                  className={cn(
                    "border-t border-border/40",
                    !enabled.has(id) || dismissed ? "text-muted-foreground/60" : "text-foreground"
                  )}
                >
                  <td className="py-1 pr-2">
                    <Switch
                      aria-label={tip.name}
                      checked={enabled.has(id)}
                      onCheckedChange={(on) => onToggle(id, on)}
                    />
                  </td>
                  <td className="whitespace-nowrap py-1 pr-2 font-sans text-xs">
                    <span className={cn(dismissed && "line-through")}>{tip.name}</span>
                    {!tip.needsText ? (
                      <span className="ml-1 text-muted-foreground" title="Events only, no text">
                        ·ev
                      </span>
                    ) : null}
                    {active ? <span className="ml-1 text-muted-foreground">●</span> : null}
                  </td>
                  {COLUMNS.map((column) => (
                    <td key={column} className="py-1 pr-2 text-right">
                      {stats[column] || ""}
                    </td>
                  ))}
                  <td className="py-1 pr-2 text-right">
                    {stats.lastConfidence == null ? "" : stats.lastConfidence.toFixed(2)}
                  </td>
                  <td className="py-1 pr-2 text-right">
                    {stats.lastMs == null ? "" : formatMs(stats.lastMs)}
                  </td>
                  <td className="py-1 text-right">
                    {stats.costUsd ? formatUsd(stats.costUsd) : ""}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex items-center gap-inline-sm font-mono text-2xs tabular-nums text-muted-foreground">
        <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-muted/60">
          <div
            className={cn(
              "h-full rounded-full",
              budgetShare >= 1 ? "bg-destructive" : "bg-foreground/70"
            )}
            style={{ width: `${budgetShare * 100}%` }}
          />
        </div>
        <span>
          {formatUsd(state.totalCostUsd)} / {formatUsd(TIP_SESSION_BUDGET_USD)}
        </span>
      </div>
    </div>
  );
}
