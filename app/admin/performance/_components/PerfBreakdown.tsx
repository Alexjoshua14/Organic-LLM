import type { PerfInsight } from "@/lib/perf/insights";
import type { LayoutStatus, PerfStats, PerfSummaryRow } from "@/lib/perf/summary-core";

import { useState } from "react";
import { ArrowUpRight } from "lucide-react";

import {
  measurement,
  formatNumber,
  formatShare,
  deviceLabel,
  pageLabel,
  metricLabel,
} from "./format";

import {
  metricKey,
  metricTarget,
  percentile,
  PERCENTILES,
  VITAL_GUIDES,
  type Percentile,
} from "@/lib/perf/dashboard";
import { PERF_CLS_PHASE, isPerfDuration, PERF_DURATIONS, PERF_PHASES } from "@/lib/perf/journeys";
import { cn } from "@/lib/utils";

type ComparisonProps = {
  selected: PerfSummaryRow;
  rows: PerfSummaryRow[];
  choose: (row: PerfSummaryRow) => void;
};
const panel =
  "flex min-w-0 flex-col gap-stack-lg rounded-2xl border border-border bg-card/75 p-inset-lg sm:p-inset-xl";
const hint = "text-xs text-muted-foreground";
const rule = "flex items-center justify-between gap-inline-sm text-sm tabular-nums";

function Meter({ share }: { share: number }) {
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-foreground/8" aria-hidden>
      <span className="block h-full rounded-full bg-chart-2" style={{ width: `${100 * share}%` }} />
    </span>
  );
}

export function PerfDistribution({
  selected,
  details,
}: {
  selected: PerfSummaryRow;
  details: PerfInsight[];
}) {
  const target = metricTarget(selected);
  const vital = VITAL_GUIDES.has(selected.phase);
  // The summary query counts against Organic's 250 ms budget. Only the
  // metric-specific time buckets count against a document vital's own guide.
  const times = details.filter((r) => r.dimension === "time");
  const samples = times.reduce((sum, r) => sum + r.samples, 0);
  const share =
    vital && selected.phase !== PERF_CLS_PHASE
      ? samples === selected.samples
        ? times.reduce((sum, r) => sum + Math.round(r.samples * r.withinBudget), 0) / samples
        : null
      : selected.withinBudget;

  if (target === null || share === null) {
    return (
      <section className={panel} aria-label="Timing distribution">
        <h2 className="text-base font-medium">Timing distribution</h2>
        <p className={hint}>Time by percentile for this measurement.</p>
        {PERCENTILES.map((p) => {
          const value = percentile(selected, p);

          return (
            <div key={p} className="flex flex-col gap-stack-sm">
              <div className={rule}>
                <span>{p}</span>
                <span>{measurement(value, selected.phase)}</span>
              </div>
              <Meter share={(value ?? 0) / Math.max(selected.p99, 1)} />
            </div>
          );
        })}
      </section>
    );
  }
  const within = Math.round(share * selected.samples);
  const misses = selected.samples - within;

  return (
    <section className={panel} aria-label="Target attainment">
      <div className={rule}>
        <h2 className="text-base font-medium">{vital ? "Within guide" : "Within budget"}</h2>
        <span className="rounded-md bg-foreground/5 px-inset-sm py-1 text-xs">
          {measurement(target, selected.phase)}
        </span>
      </div>
      <div className="relative mx-auto my-auto flex size-44 shrink-0 flex-col items-center justify-center sm:size-48">
        <svg aria-hidden className="absolute inset-0 size-full -rotate-90" viewBox="0 0 100 100">
          <circle
            cx="50"
            cy="50"
            r="45"
            strokeWidth="6"
            fill="none"
            stroke="currentColor"
            className="text-chart-3"
          />
          <circle
            cx="50"
            cy="50"
            r="45"
            strokeWidth="6"
            pathLength="100"
            strokeDasharray={`${share * 100} 100`}
            fill="none"
            stroke="currentColor"
            className="text-chart-2"
          />
        </svg>
        <span className="text-3xl font-medium tracking-tight tabular-nums">
          {formatShare(share)}
        </span>
        <span className={hint}>≤ {measurement(target, selected.phase)}</span>
      </div>
      <div className="flex flex-col gap-stack-sm">
        <div className={rule}>
          <span className="flex items-center gap-inline-sm">
            <span className="size-2 rounded-full bg-chart-2" />
            Within {measurement(target, selected.phase)}
          </span>
          {formatNumber(within)}
        </div>
        <div className={rule}>
          <span className="flex items-center gap-inline-sm">
            <span className="size-2 rounded-full bg-chart-3" />
            Over {measurement(target, selected.phase)}
          </span>
          {formatNumber(misses)}
        </div>
      </div>
      <p className={hint}>
        {vital
          ? "Document guidance is assessed at p75."
          : "Each completed action counts once. These are real visits, separate from CI tests."}
      </p>
    </section>
  );
}

export function WebVitals({
  selected,
  rows,
  choose,
  layout,
}: ComparisonProps & { layout?: LayoutStatus }) {
  return (
    <section className={panel} aria-labelledby="document-heading">
      <div className="flex flex-wrap items-baseline justify-between gap-inline-sm">
        <h2 id="document-heading" className="text-base font-medium">
          Web vitals
        </h2>
        <span className={hint}>
          Initial page · {pageLabel(selected.route)} · {deviceLabel(selected.device)} · p75
        </span>
      </div>
      <div className="grid grid-cols-2 gap-inline-md sm:grid-cols-3 lg:grid-cols-5">
        {Array.from(VITAL_GUIDES, ([phase, guide]) => {
          const row = rows.find(
            (r) =>
              r.journey === "load" &&
              r.kind === "phase" &&
              r.phase === phase &&
              r.device === selected.device &&
              r.route === selected.route
          );
          const value = row ? percentile(row, "p75") : null;

          return (
            <button
              key={phase}
              type="button"
              disabled={!row}
              aria-pressed={selected.phase === phase}
              onClick={() => row && choose(row)}
              className={cn(
                "organic-focus flex min-w-0 flex-col items-start gap-stack-sm rounded-xl border p-inset-md text-left sm:p-inset-lg",
                phase === PERF_CLS_PHASE && "col-span-2 sm:col-span-1",
                selected.phase === phase ? "border-chart-2/60 bg-chart-2/5" : "border-border"
              )}
            >
              <span className="flex w-full items-center justify-between gap-inline-sm text-xs font-medium">
                {guide.name}
                {row && <ArrowUpRight aria-hidden className="size-4 text-muted-foreground" />}
              </span>
              <span className="text-xl font-medium tracking-tight tabular-nums">
                {measurement(value, phase)}
              </span>
              <span className={hint}>
                {row
                  ? metricLabel(row)
                  : phase === PERF_CLS_PHASE && layout === "pending"
                    ? "Awaiting migration"
                    : phase === PERF_CLS_PHASE && layout === "error"
                      ? "Unavailable"
                      : "No samples"}
              </span>
              <span className="mt-auto flex flex-wrap items-center gap-inline-sm text-xs tabular-nums">
                {value !== null && (
                  <span
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      value <= guide.target ? "bg-chart-2" : "bg-chart-3"
                    )}
                  />
                )}
                {row &&
                  (value === null
                    ? "Needs 4 samples"
                    : `${value <= guide.target ? "Within" : "Over"} ${measurement(guide.target, phase)}`)}
              </span>
            </button>
          );
        })}
      </div>
      <p className={hint}>
        CLS is a unitless score for unexpected movement. Lower is better. Interaction timing
        requires input in a supported browser.
      </p>
    </section>
  );
}

type Bar = { phase?: string; label: string; stats: PerfStats; target?: PerfSummaryRow };
function Bars({
  items,
  level,
  choose,
}: {
  items: Bar[];
  level: Percentile;
  choose: ComparisonProps["choose"];
}) {
  const max = Math.max(0, ...items.map((item) => percentile(item.stats, level) ?? 0)) || 1;

  if (!items.length) return <p className={hint}>No samples for this breakdown.</p>;

  return (
    <ul className="flex flex-col gap-stack-sm">
      {items.map(({ label, stats, target, phase }) => {
        const value = percentile(stats, level);
        const content = (
          <>
            <span className="flex w-full items-baseline justify-between gap-inline-md text-sm">
              <span>
                {label} <span className={hint}>· {formatNumber(stats.samples)}</span>
              </span>
              <span className="shrink-0 tabular-nums">
                {measurement(value, target?.phase ?? phase ?? "")}
              </span>
            </span>
            <Meter share={(value ?? 0) / max} />
          </>
        );
        const style =
          "flex min-h-11 w-full flex-col justify-center gap-stack-xs rounded-md text-left";

        return (
          <li key={label}>
            {target ? (
              <button
                type="button"
                className={cn(style, "organic-focus")}
                onClick={() => choose(target)}
              >
                {content}
              </button>
            ) : (
              <div className={style}>{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

const groups = {
  page: "Page & device",
  build: "App version",
  conn: "Connection",
  trigger: "Started by",
};
const stages = { time: "Time spent", mark: "Milestones" };
const picker =
  "organic-focus min-h-11 min-w-0 rounded-lg border border-border bg-card px-inset-sm text-xs";
const segmentNames = Object.values(PERF_DURATIONS).filter((name) => name.startsWith("seg:"));

export function PerfBreakdown({
  selected,
  rows,
  details,
  level,
  choose,
}: ComparisonProps & { details: PerfInsight[]; level: Percentile }) {
  const [group, setGroup] = useState<keyof typeof groups>("page");
  const [stage, setStage] = useState<keyof typeof stages>("time");
  const same = rows.filter(
    (r) =>
      r.journey === selected.journey && r.device === selected.device && r.route === selected.route
  );
  const history = selected.phase.startsWith("history:");
  const errors = same.find((r) => r.phase === PERF_DURATIONS.historyError)?.samples;
  const steps = same.filter(
    (r) =>
      r.kind === "phase" &&
      !VITAL_GUIDES.has(r.phase) &&
      r.phase.startsWith("history:") === history &&
      r.phase !== PERF_DURATIONS.historyError &&
      r.phase !== PERF_PHASES.chatReady &&
      r.phase !== PERF_PHASES.chatUsable &&
      isPerfDuration(r.phase) === (stage === "time")
  );
  const bars = steps
    .sort((a, b) => (stage === "time" ? b.p50 - a.p50 : a.p50 - b.p50))
    .map((r) => ({ label: metricLabel(r), stats: r, target: r }));
  const segments = segmentNames.flatMap((name) => bars.filter((b) => b.target.phase === name));
  const remaining = bars.filter((b) => !segments.includes(b));
  const comparison: Bar[] =
    group === "page"
      ? rows
          .filter((r) => metricKey(r) === metricKey(selected))
          .map((r) => ({
            label: `${pageLabel(r.route)} · ${deviceLabel(r.device)}`,
            stats: r,
            target: r,
          }))
      : details
          .filter((r) => r.dimension === group)
          .map((r) => ({ phase: selected.phase, label: r.bucket, stats: r }));
  const ranked = comparison.sort((a, b) => b.stats.samples - a.stats.samples);

  return (
    <div className="grid min-w-0 gap-inline-lg lg:grid-cols-2">
      <section className={panel}>
        <header className="flex flex-wrap items-center justify-between gap-inline-sm">
          <h2 className="text-base font-medium">
            {history ? "Earlier messages" : "Where time goes"} · {level}
          </h2>
          {!history && (
            <select
              aria-label="Step type"
              value={stage}
              className={picker}
              onChange={(e) => setStage(e.currentTarget.value as keyof typeof stages)}
            >
              {Object.entries(stages).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </header>
        <p className={hint}>
          {stage === "time"
            ? "Durations can overlap. Their percentiles do not add up to the total."
            : "Milestones are measured from the start of this action."}{" "}
          Each count is a sample size.
        </p>
        <Bars
          items={segments.length ? segments : remaining.slice(0, 6)}
          level={level}
          choose={choose}
        />
        {(segments.length ? remaining.length > 0 : remaining.length > 6) && (
          <details>
            <summary className="organic-focus w-fit cursor-pointer rounded-md py-inset-sm text-xs">
              More measurements
            </summary>
            <Bars
              items={segments.length ? remaining : remaining.slice(6)}
              level={level}
              choose={choose}
            />
          </details>
        )}
        {errors && (
          <p className={hint}>
            {formatNumber(errors)} failed requests for earlier messages, tracked separately.
          </p>
        )}
      </section>
      <section className={panel}>
        <header className="flex flex-wrap items-center justify-between gap-inline-sm">
          <h2 className="text-base font-medium">Comparisons · {level}</h2>
          <select
            aria-label="Compare by"
            value={group}
            className={picker}
            onChange={(e) => setGroup(e.currentTarget.value as keyof typeof groups)}
          >
            {Object.entries(groups).map(([key, name]) => (
              <option key={key} value={key} disabled={key !== "page" && !details.length}>
                {name}
              </option>
            ))}
          </select>
        </header>
        <p className={hint}>
          {metricLabel(selected)} by {groups[group].toLowerCase()}, with sample counts.
        </p>
        <Bars items={ranked.slice(0, 8)} level={level} choose={choose} />
        {ranked.length > 8 && (
          <details>
            <summary className="organic-focus w-fit cursor-pointer rounded-md py-inset-sm text-xs">
              More groups
            </summary>
            <Bars items={ranked.slice(8)} level={level} choose={choose} />
          </details>
        )}
      </section>
    </div>
  );
}
