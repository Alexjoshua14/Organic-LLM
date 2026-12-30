"use client";

import type { ReactNode } from "react";
import type { PerfInsights } from "@/lib/perf/insights";
import type {
  LayoutStatus,
  PerfRange,
  PerfSummaryResult,
  PerfSummaryRow,
} from "@/lib/perf/summary-core";

import { CalendarDays, ChevronDown, LockKeyhole, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import {
  deviceLabel,
  measurement,
  metricNumber,
  formatNumber,
  metricLabel,
  pageLabel,
} from "./format";
import { PerfTrend } from "./PerfTrend";
import { PerfBreakdown, PerfDistribution, WebVitals } from "./PerfBreakdown";

import {
  closestRow,
  metricKey,
  metricTarget,
  percentile,
  performanceHref,
  PERCENTILES,
  RANGE_LABELS,
  SAMPLE_FLOORS,
  VITAL_GUIDES,
  type Percentile,
} from "@/lib/perf/dashboard";
import { PERF_CLS_PHASE, PERF_NAVIGATION_JOURNEYS, PERF_JOURNEY_LABELS } from "@/lib/perf/journeys";
import { cn } from "@/lib/utils";

type Props = {
  range: PerfRange;
  status: PerfSummaryResult["status"];
  layout?: LayoutStatus;
  rows: PerfSummaryRow[];
  selected?: PerfSummaryRow;
  insights?: PerfInsights;
  buckets: string[];
  children?: ReactNode;
};

const ranges = Object.keys(RANGE_LABELS) as PerfRange[];
const selectable =
  "organic-focus flex min-h-11 items-center justify-center rounded-lg px-inset-md text-sm transition-colors";
const field =
  "organic-focus min-h-11 w-full min-w-0 appearance-none rounded-xl border border-border bg-card/80 pr-9 pl-inset-md text-sm text-foreground";
const arrow = (
  <ChevronDown
    aria-hidden
    className="pointer-events-none absolute right-3 bottom-3.5 size-4 text-muted-foreground"
  />
);

function Filters({
  rows,
  selected,
  choose,
}: {
  rows: PerfSummaryRow[];
  selected: PerfSummaryRow;
  choose: (row: PerfSummaryRow) => void;
}) {
  const series = new Map<string, PerfSummaryRow>();
  const current = metricKey(selected);

  for (const row of rows) {
    const existing = series.get(metricKey(row));

    series.set(metricKey(row), existing ? closestRow([row, existing], selected) : row);
  }
  const metrics = [...series.values()].filter(
    (row) =>
      row.kind === "journey" ||
      metricKey(row) === current ||
      !series.has(metricKey({ ...row, kind: "journey" }))
  );
  const matches = rows.filter((row) => metricKey(row) === current);
  const routes = Array.from(new Set(matches.map((row) => row.route)));
  const devices = matches.filter((row) => row.route === selected.route);

  return (
    <div className="grid grid-cols-2 gap-inline-md md:grid-cols-4">
      <label className="relative col-span-2 flex min-w-0 flex-col gap-stack-xs text-xs text-muted-foreground">
        Measurement
        <select
          aria-label="Measurement"
          className={field}
          value={current}
          onChange={(e) => choose(series.get(e.currentTarget.value)!)}
        >
          {PERF_NAVIGATION_JOURNEYS.map((journey) => {
            const group = metrics.filter((row) => row.journey === journey);

            return group.length ? (
              <optgroup key={journey} label={PERF_JOURNEY_LABELS[journey]}>
                {group
                  .sort(
                    (a, b) =>
                      a.kind.localeCompare(b.kind) || metricLabel(a).localeCompare(metricLabel(b))
                  )
                  .map((row) => (
                    <option key={metricKey(row)} value={metricKey(row)}>
                      {PERF_JOURNEY_LABELS[journey]} · {metricLabel(row)}
                    </option>
                  ))}
              </optgroup>
            ) : null;
          })}
        </select>
        {arrow}
      </label>
      <label className="relative flex min-w-0 flex-col gap-stack-xs text-xs text-muted-foreground">
        Page
        <select
          aria-label="Page"
          className={field}
          value={selected.route}
          onChange={(e) =>
            choose(
              closestRow(
                matches.filter((row) => row.route === e.currentTarget.value),
                selected
              )
            )
          }
        >
          {routes.map((route) => (
            <option key={route} value={route}>
              {pageLabel(route)}
            </option>
          ))}
        </select>
        {arrow}
      </label>
      <label className="relative flex min-w-0 flex-col gap-stack-xs text-xs text-muted-foreground">
        Device
        <select
          aria-label="Device"
          className={field}
          value={selected.device}
          onChange={(e) => choose(devices.find((row) => row.device === e.currentTarget.value)!)}
        >
          {devices.map((row) => (
            <option key={row.device} value={row.device}>
              {deviceLabel(row.device)}
            </option>
          ))}
        </select>
        {arrow}
      </label>
    </div>
  );
}

function Measurement({
  selected,
  insights,
  buckets,
  rows,
  choose,
  layout,
}: Pick<Props, "buckets" | "rows" | "layout"> & {
  selected: PerfSummaryRow;
  insights: PerfInsights;
  choose: (row: PerfSummaryRow) => void;
}) {
  const cls = selected.phase === PERF_CLS_PHASE;
  const target = metricTarget(selected);
  const vital = VITAL_GUIDES.has(selected.phase);
  const details = insights.status === "ok" ? insights.rows : [];
  // With sparse activity prefer a visible median over a blank trend. Vitals
  // retain their p75 reference whenever the overall sample supports it.
  const [level, setLevel] = useState<Percentile>(() => {
    const intervals = details.filter((row) => row.dimension === "time");

    if (selected.samples < SAMPLE_FLOORS.p75) return "p50";
    if (!vital && intervals.length && intervals.every((row) => row.samples < SAMPLE_FLOORS.p75))
      return "p50";

    return "p75";
  });
  const value = percentile(selected, level);

  return (
    <>
      <div className="grid min-w-0 gap-inline-lg lg:grid-cols-3">
        <section
          className="min-w-0 rounded-2xl border border-border bg-card/75 p-inset-lg sm:p-inset-xl lg:col-span-2"
          aria-label={cls ? "Layout stability trend" : "Timing trend"}
        >
          <header className="flex flex-wrap items-center justify-between gap-inline-sm">
            <h2 className="text-base font-medium">{metricLabel(selected)}</h2>
            <span className="text-xs tabular-nums text-muted-foreground">
              {formatNumber(selected.samples)} samples
            </span>
          </header>
          <div className="mt-stack-lg grid grid-cols-2 gap-inline-sm sm:grid-cols-4">
            {PERCENTILES.map((p) => {
              const timing = percentile(selected, p);

              return (
                <button
                  key={p}
                  type="button"
                  aria-pressed={p === level}
                  aria-label={`${p}, ${timing === null ? "needs " + SAMPLE_FLOORS[p] + " samples" : measurement(timing, selected.phase)}`}
                  disabled={timing === null}
                  onClick={() => setLevel(p)}
                  className={cn(
                    "organic-focus flex min-h-11 min-w-0 flex-col gap-stack-xs rounded-xl border p-inset-sm text-left sm:px-inset-md",
                    p === level
                      ? "border-chart-2/50 bg-chart-2/10"
                      : "border-transparent hover:text-foreground disabled:text-muted-foreground"
                  )}
                >
                  <span className="text-xs text-muted-foreground">{p}</span>
                  <span className="break-all text-lg font-medium tracking-tight tabular-nums sm:text-xl">
                    {timing === null ? "—" : metricNumber(timing, selected.phase)}
                    {timing !== null && !cls && (
                      <span className="ml-1 text-xs font-normal text-muted-foreground">ms</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          <div
            className="mt-stack-lg flex flex-wrap items-center justify-between gap-inline-sm text-xs text-muted-foreground"
            aria-live="polite"
          >
            <span className="inline-flex items-center gap-inline-sm">
              <span className="size-2 rounded-full bg-chart-2" />
              {level.slice(1)}% {cls ? "scored" : "finished in"}{" "}
              {measurement(value, selected.phase)} or less
            </span>
            {target !== null && (
              <span className="inline-flex items-center gap-inline-sm">
                <span className="w-5 border-t border-dashed border-chart-3" />
                {measurement(target, selected.phase)} {vital ? "guide" : "budget"}
              </span>
            )}
          </div>
          {insights.status === "ok" && details.some((row) => row.dimension === "time") ? (
            <PerfTrend
              phase={selected.phase}
              buckets={buckets}
              level={level}
              rows={details}
              target={target}
            />
          ) : (
            <p className="mt-stack-lg rounded-xl bg-muted/40 p-inset-md text-xs text-muted-foreground">
              {insights.status === "pending" ? (
                <>
                  The filtered timeline and breakdowns need <code>perf_insights.sql</code>. Summary
                  figures are available.
                </>
              ) : (
                "The filtered timeline is unavailable. Refresh to try again."
              )}
            </p>
          )}
          <p className="text-xs text-muted-foreground">
            Gaps mark missing or insufficient data. The minimum is 4 samples for p75, 20 for p95 and
            100 for p99.
          </p>
        </section>
        <PerfDistribution selected={selected} details={details} />
      </div>
      <WebVitals layout={layout} selected={selected} rows={rows} choose={choose} />
      <PerfBreakdown
        selected={selected}
        rows={rows}
        details={details}
        choose={choose}
        level={level}
      />
    </>
  );
}

export function PerformanceDashboard({
  range,
  status,
  layout,
  selected,
  rows,
  insights,
  buckets,
  children,
}: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const change = (period: PerfRange, row?: PerfSummaryRow) =>
    start(() => router.push(performanceHref(period, row), { scroll: false }));
  const choose = (row: PerfSummaryRow) => change(range, row);

  return (
    <div className="flex min-w-0 flex-col gap-stack-xl" aria-busy={pending}>
      <header className="flex flex-wrap items-center justify-between gap-inline-md">
        <div className="flex flex-col gap-stack-xs">
          <h1 className="text-2xl font-medium tracking-tight">Performance</h1>
          <p className="inline-flex items-center gap-inline-sm text-xs text-muted-foreground">
            <LockKeyhole aria-hidden className="size-3.5" /> Admin only · Anonymous measurements
            from people who share them
          </p>
        </div>
        <div className="flex items-center gap-inline-sm">
          <div
            className="flex items-center gap-inline-sm rounded-xl border border-border bg-card/70 p-1"
            role="group"
            aria-label="Time range"
          >
            <CalendarDays
              aria-hidden
              className="ml-2 hidden size-4 text-muted-foreground sm:block"
            />
            {ranges.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={range === key}
                className={cn(
                  selectable,
                  range === key
                    ? "bg-foreground/10 text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                )}
                onClick={() => change(key, selected)}
              >
                {RANGE_LABELS[key]}
              </button>
            ))}
          </div>
          <button
            type="button"
            aria-label="Refresh measurements"
            className="organic-focus flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-card/70 text-muted-foreground hover:text-foreground"
            onClick={() => start(() => router.refresh())}
          >
            <RefreshCw
              aria-hidden
              className={cn("size-4", pending && "motion-safe:animate-spin")}
            />
          </button>
        </div>
      </header>
      {selected && insights ? (
        <>
          <Filters selected={selected} rows={rows} choose={choose} />
          <Measurement
            key={performanceHref(range, selected)}
            selected={selected}
            insights={insights}
            layout={layout}
            buckets={buckets}
            rows={rows}
            choose={choose}
          />
        </>
      ) : (
        <div
          className="flex flex-col items-start gap-stack-md rounded-xl border border-border bg-card/70 p-inset-xl text-sm"
          role="status"
        >
          {status === "pending" ? (
            <p>
              Collection is waiting for <code>perf_metrics.sql</code> in Supabase.
            </p>
          ) : status === "error" ? (
            <p>Unable to read measurements. Refresh to try again.</p>
          ) : rows.length === 0 ? (
            <p>
              No shared measurements in the last {RANGE_LABELS[range]}. Try a longer range or check
              again after people opt in.
            </p>
          ) : (
            <>
              <p>No measurements match these filters in the last {RANGE_LABELS[range]}.</p>
              <button
                type="button"
                className={cn(selectable, "border border-border")}
                onClick={() => change(range)}
              >
                Reset filters
              </button>
            </>
          )}
        </div>
      )}
      {children && (
        <details className="min-w-0 rounded-2xl border border-border bg-card/70 px-inset-lg sm:px-inset-xl">
          <summary className="organic-focus cursor-pointer rounded-lg py-inset-lg text-sm font-medium">
            All measurements across pages and devices
          </summary>
          <div className="min-w-0 pb-inset-lg">{children}</div>
        </details>
      )}
    </div>
  );
}
