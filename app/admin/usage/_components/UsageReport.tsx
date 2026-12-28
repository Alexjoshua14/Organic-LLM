"use client";

import type { TokenAnalytics, TokenTotals } from "@/lib/usage/token-analytics";

import { useMemo, useState } from "react";
import { ArrowRight, X } from "lucide-react";

import { UsageTrend, inputFills, percent } from "./UsageTrend";

import { glass } from "@/components/design-system/primitives";
import { Button } from "@/components/third-party/ui/button";
import { UsageSectionHeader } from "@/components/usage/usage-section-header";
import { UsageStatCard } from "@/components/usage/usage-stat-card";
import { spacing } from "@/lib/design-tokens/spacing";
import { formatTokenCount } from "@/lib/usage/format";
import {
  cacheRate,
  dailyUsage,
  groupTokens,
  surfaceLabel,
  tokenTotals,
  usageCost,
} from "@/lib/usage/token-analytics";
import { cn } from "@/lib/utils";

export type ReportFilters = { surface: string; model: string };
type Group = TokenTotals & { key: string };

function compareSpend(a: Group, b: Group) {
  return (
    (b.costMicros ?? 0) - (a.costMicros ?? 0) || b.input - a.input || a.key.localeCompare(b.key)
  );
}

function CacheBar({ row, maximum }: { row: TokenTotals; maximum: number }) {
  return (
    <span
      role="img"
      aria-label={
        row.cached.toLocaleString() +
        " cached, " +
        row.uncached.toLocaleString() +
        " uncached, " +
        row.unknown.toLocaleString() +
        " unknown"
      }
      className="flex h-2 w-full overflow-hidden rounded-full bg-muted/20"
    >
      {[row.cached, row.uncached, row.unknown].map((n, i) => (
        <span
          key={inputFills[i]}
          className={inputFills[i]}
          style={{ width: maximum > 0 ? (n / maximum) * 100 + "%" : "0%" }}
        />
      ))}
    </span>
  );
}

function Breakdown({
  title,
  rows,
  selected,
  onSelect,
  volume,
}: {
  title: string;
  rows: Group[];
  selected?: string;
  onSelect?: (key: string) => void;
  volume?: boolean;
}) {
  const maximum = rows.reduce((n, row) => Math.max(n, row.input), 0);
  const [expanded, setExpanded] = useState(false);
  const initial = 6;

  return (
    <section className={cn("min-w-0", spacing.card.blockItems)} aria-label={title}>
      <UsageSectionHeader title={title} />
      {(expanded ? rows : rows.slice(0, initial)).map((row) => {
        const content = (
          <>
            <span className="flex flex-wrap items-baseline justify-between gap-inline-sm">
              <span className="min-w-0 break-all text-sm">
                {onSelect ? surfaceLabel(row.key) : row.key}
              </span>
              <span className="shrink-0 text-sm font-medium tabular-nums">
                {usageCost(row.costMicros, true)}
              </span>
            </span>
            <CacheBar row={row} maximum={volume ? maximum : row.input} />
            <span className="block text-xs tabular-nums text-muted-foreground">
              {row.calls.toLocaleString()} calls · {formatTokenCount(row.input)} in ·{" "}
              {formatTokenCount(row.output)} out · {percent(cacheRate(row))} cached
            </span>
          </>
        );
        const className = cn(
          "block w-full rounded-lg py-inset-sm text-left",
          spacing.card.labelStack
        );

        return onSelect ? (
          <button
            key={row.key}
            className={cn(
              className,
              "organic-focus organic-lumen-interactive cursor-pointer",
              selected === row.key && "font-semibold dark:text-lumen"
            )}
            onClick={() => onSelect(selected === row.key ? "" : row.key)}
            aria-pressed={selected === row.key}
          >
            {content}
          </button>
        ) : (
          <div className={className} key={row.key}>
            {content}
          </div>
        );
      })}
      {rows.length > initial && (
        <Button size="sm" variant="ghost" onClick={() => setExpanded((value) => !value)}>
          {expanded ? "Show less" : "Show all " + rows.length}
        </Button>
      )}
    </section>
  );
}

const filterControl =
  "organic-focus organic-lumen-interactive min-h-11 min-w-0 max-w-full rounded-lg border border-border/60 bg-background/50 px-inset-sm text-sm sm:max-w-64 md:min-h-9";

export function UsageReport({
  data,
  days,
  filters,
  setFilters,
  onUsers,
}: {
  data: TokenAnalytics;
  days: number;
  filters: ReportFilters;
  setFilters: (filters: ReportFilters) => void;
  onUsers?: () => void;
}) {
  const { model, surface } = filters;
  const [volume, setVolume] = useState(true);
  const { models, surfaces } = useMemo(
    () => ({
      models: Array.from(new Set(data.rows.map((r) => r.model))).sort(),
      surfaces: Array.from(new Set(["strata", ...data.rows.map((r) => r.surface)])).sort(),
    }),
    [data]
  );
  const { rows, totals, daily, bySurface, byModel, byOperation } = useMemo(() => {
    const byFilter = data.rows.filter((row) => !model || model === row.model);
    const rows = surface ? byFilter.filter((row) => row.surface === surface) : byFilter;

    return {
      rows,
      totals: tokenTotals(rows),
      daily: dailyUsage(rows, data.start, days),
      bySurface: groupTokens(byFilter, "surface").sort(compareSpend),
      byModel: groupTokens(rows, "model").sort(compareSpend),
      byOperation: groupTokens(rows, "operation").sort(compareSpend),
    };
  }, [data, model, surface, days]);

  const hasCost = totals.costMicros !== null;
  const filtered = Boolean(surface || model);
  const clear = () => setFilters({ model: "", surface: "" });
  const selectSurface = (value: string) => setFilters({ surface: value, model });
  const stamp = new Date(data.end).toISOString();

  return (
    <div className={spacing.card.section}>
      <div className="grid grid-cols-2 items-center gap-inline-sm sm:flex sm:flex-wrap">
        <Button
          variant={surface === "strata" ? "secondary" : "ghost"}
          className="min-h-11 max-sm:row-start-2 md:min-h-9"
          size="sm"
          aria-pressed={surface === "strata"}
          onClick={() => selectSurface(surface === "strata" ? "" : "strata")}
        >
          Strata
        </Button>
        <select
          aria-label="Surface"
          className={filterControl}
          value={surface}
          onChange={(e) => selectSurface(e.target.value)}
        >
          <option value="">All surfaces</option>
          {surface && !surfaces.includes(surface) && (
            <option value={surface}>{surfaceLabel(surface)}</option>
          )}
          {surfaces.map((key) => (
            <option key={key} value={key}>
              {surfaceLabel(key)}
            </option>
          ))}
        </select>
        <select
          aria-label="Model"
          className={filterControl}
          value={model}
          onChange={(e) => setFilters({ surface, model: e.target.value })}
        >
          <option value="">All models</option>
          {model && !models.includes(model) && <option value={model}>{model}</option>}
          {models.map((key) => (
            <option key={key} value={key}>
              {key}
            </option>
          ))}
        </select>
        {filtered && (
          <Button
            size="sm"
            className={cn("min-h-11 md:min-h-9", onUsers && "max-sm:col-span-2 max-sm:row-start-3")}
            variant="ghost"
            onClick={clear}
          >
            <X aria-hidden />
            Clear filters
          </Button>
        )}
        {onUsers && (
          <Button
            className="min-h-11 max-sm:row-start-2 sm:ml-auto md:min-h-9"
            size="sm"
            variant="ghost"
            onClick={onUsers}
          >
            View by user
            <ArrowRight aria-hidden />
          </Button>
        )}
      </div>
      {!rows.length ? (
        <p role="status" className="text-sm text-muted-foreground">
          {filtered ? "No usage matches these filters." : "No recorded usage in this range."}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-inline-sm lg:grid-cols-4">
            <UsageStatCard label="Gross cost · USD" value={usageCost(totals.costMicros)} />
            <UsageStatCard label="Recorded calls" value={totals.calls.toLocaleString()} />
            <UsageStatCard label="Input tokens" value={formatTokenCount(totals.input)} />
            <UsageStatCard label="Output tokens" value={formatTokenCount(totals.output)} />
          </div>
          <p className="text-xs leading-relaxed tabular-nums text-muted-foreground">
            {hasCost
              ? "Ledger charges of " + usageCost(totals.costMicros, true) + " before adjustments."
              : "Cost and reasoning require the updated usage report."}{" "}
            Updated {stamp.slice(0, 10)} at {stamp.slice(11, 16)} UTC.
          </p>
          <div
            className={cn(
              glass(),
              "grid min-w-0 gap-stack-lg rounded-2xl p-inset-lg sm:p-inset-xl lg:grid-cols-5"
            )}
          >
            <div className="min-w-0 lg:col-span-3">
              <UsageTrend key={String(hasCost)} days={daily} hasCost={hasCost} />
            </div>
            <div className="min-w-0 space-y-stack-md lg:col-span-2">
              <div className="flex flex-wrap items-center justify-between gap-inline-sm">
                <h3 className="text-sm font-medium">Input cache</h3>
                <Button
                  size="sm"
                  className="min-h-11 text-xs md:min-h-9"
                  variant="ghost"
                  onClick={() => setVolume((value) => !value)}
                >
                  {volume ? "Show percentages" : "Show volume"}
                </Button>
              </div>
              <div className={spacing.card.labelStack}>
                <p className="text-xl tabular-nums">
                  {percent(cacheRate(totals))}{" "}
                  <span className="text-xs text-muted-foreground">of reported input cached</span>
                </p>
                <p className="text-xs tabular-nums text-muted-foreground">
                  {percent(totals.input ? (totals.cached + totals.uncached) / totals.input : null)}{" "}
                  coverage · {totals.reasoning?.toLocaleString() ?? "N/A"} reasoning tokens
                </p>
              </div>
              <div className="flex flex-wrap gap-inline-md text-xs text-muted-foreground">
                {["Cached", "Uncached", "Unknown"].map((label, i) => (
                  <span key={label} className="flex items-center gap-inline-sm">
                    <span className={cn("size-2 rounded-full", inputFills[i])} />
                    {label}
                  </span>
                ))}
              </div>
              <Breakdown
                title={surface ? "Compare surfaces" : "Surfaces"}
                rows={bySurface}
                volume={volume}
                onSelect={selectSurface}
                selected={surface}
              />
            </div>
          </div>
          <div className="grid min-w-0 gap-stack-xl lg:grid-cols-2">
            <Breakdown title="Models" rows={byModel} volume={volume} />
            <Breakdown title="Operations" rows={byOperation} volume={volume} />
          </div>
          <details className="text-xs leading-relaxed text-muted-foreground">
            <summary className="organic-focus organic-lumen-interactive w-fit cursor-pointer rounded-md py-inset-sm">
              How usage is measured
            </summary>
            <div className={spacing.card.blockItems}>
              <p>
                Gross USD uses recorded Gateway charges where available and model price estimates
                otherwise. The ledger shows adjustments separately. Services outside the model
                ledger, including standalone voice and web search fees, are excluded.
              </p>
              <p>
                Calls count recorded model steps. Reasoning is part of output. Cache rates use
                reported input only. Older counts and audio input with incomplete cache data are
                unknown.
              </p>
              <p>
                {totals.cached.toLocaleString()} cached, {totals.uncached.toLocaleString()} uncached
                and {totals.unknown.toLocaleString()} unknown input tokens. All dates are UTC.
              </p>
            </div>
          </details>
        </>
      )}
    </div>
  );
}
