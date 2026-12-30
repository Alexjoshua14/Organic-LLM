import type { Percentile } from "@/lib/perf/dashboard";
import type { PerfInsight } from "@/lib/perf/insights";

import { useId, useState } from "react";

import { measurement, metricNumber, formatNumber } from "./format";

import { PERF_CLS_PHASE } from "@/lib/perf/journeys";
import { percentile, SAMPLE_FLOORS } from "@/lib/perf/dashboard";

const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const day = (key: string) => date.format(new Date(key.slice(0, 10) + "T00:00:00Z"));

function label(key: string, compact = false) {
  if (!key.includes("T")) return day(key);

  return `${compact ? "" : day(key) + " · "}${key.slice(-2)}:00`;
}

function chartStep(max: number) {
  const unit = 10 ** Math.floor(Math.log10(max));
  const step = [1, 1.25, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((v) => v * unit >= max);

  return (step ?? 10) * unit;
}

/** The x axis always covers the requested window. Empty and undersampled buckets
 * break the line and area; a lone observation still gets a point. */
export function PerfTrend({
  buckets,
  rows,
  level,
  target,
  phase,
}: {
  phase: string;
  buckets: string[];
  rows: PerfInsight[];
  level: Percentile;
  target: number | null;
}) {
  const gradient = useId();
  const [hover, setHover] = useState<number | null>(null);
  const [focused, setFocused] = useState(false);
  const [cursor, setCursor] = useState(buckets.length - 1);
  const byTime = new Map(rows.filter((r) => r.dimension === "time").map((r) => [r.bucket, r]));
  const points = buckets.map((bucket, i) => {
    const row = byTime.get(bucket);

    return { bucket, i, value: row ? percentile(row, level) : null, samples: row?.samples ?? 0 };
  });
  const last = points.length - 1;
  const active = hover ?? (focused ? cursor : null);
  const focus = active === null ? null : points[active];
  const intervals = phase === PERF_CLS_PHASE ? 5 : 4;
  const peak = Math.max(target ?? 0, ...points.map((p) => p.value ?? 0)) || 1;
  // Round the step so fractional scores get readable tick labels.
  const step = chartStep((peak * 1.08) / intervals);
  const top = step * intervals;
  const x = (i: number) => (last > 0 ? (100 * i) / last : 50);
  const y = (v: number) => 100 * (1 - v / top);
  const runs: string[][] = [];
  const text = (point: (typeof points)[number]) =>
    point.value !== null
      ? measurement(point.value, phase)
      : point.samples
        ? "Too few samples"
        : "No samples";

  for (const point of points) {
    if (point.value === null) continue;
    if (points[point.i - 1]?.value == null) runs.push([]);
    runs[runs.length - 1]!.push(`${x(point.i)},${y(point.value)}`);
  }

  if (!runs.length) {
    return (
      <div className="flex min-h-36 flex-col items-center justify-center gap-stack-sm rounded-xl bg-muted/30 p-inset-lg text-center text-sm">
        <span>No intervals have enough samples for {level}.</span>
        <span className="text-xs text-muted-foreground">
          Each interval needs {SAMPLE_FLOORS[level]} samples. Try p50 or a wider time range.
        </span>
      </div>
    );
  }
  const xTicks = Array.from(
    new Set([0, Math.round(last / 4), Math.round(last / 2), Math.round((3 * last) / 4), last])
  );
  const current = points[cursor] ?? points[last]!;

  return (
    <div className="min-w-0">
      <div className="relative mt-stack-xl mr-1 mb-8 ml-14 h-48 text-2xs tabular-nums text-muted-foreground sm:h-56">
        {Array.from({ length: intervals + 1 }, (_, i) => (
          <div
            key={i}
            className="absolute inset-x-0 border-t border-border/70"
            style={{ top: `${(i / intervals) * 100}%` }}
          >
            <span className="absolute right-full -translate-y-1/2 pr-inset-sm whitespace-nowrap">
              {metricNumber((intervals - i) * step, phase)}
            </span>
          </div>
        ))}
        <svg
          aria-hidden
          className="absolute inset-0 size-full overflow-visible text-chart-2"
          preserveAspectRatio="none"
          viewBox="0 0 100 100"
        >
          <defs>
            <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
              <stop offset="0%" stopColor="currentColor" stopOpacity="0.22" />
              <stop offset="100%" stopColor="currentColor" stopOpacity="0.01" />
            </linearGradient>
          </defs>
          {runs.map(
            (run, i) =>
              run.length > 1 && (
                <g key={i}>
                  <polygon
                    points={`${run[0]!.split(",")[0]},100 ${run.join(" ")} ${run[run.length - 1]!.split(",")[0]},100`}
                    fill={`url(#${gradient})`}
                  />
                  <polyline
                    points={run.join(" ")}
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    vectorEffect="non-scaling-stroke"
                  />
                </g>
              )
          )}
        </svg>
        {target !== null && (
          <span
            aria-hidden
            className="absolute inset-x-0 border-t border-dashed border-chart-3"
            style={{ top: `${y(target)}%` }}
          />
        )}
        {points.map(
          (p) =>
            p.value !== null && (
              <span
                key={p.bucket}
                aria-hidden
                className="absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-background bg-chart-2"
                style={{ left: `${x(p.i)}%`, top: `${y(p.value)}%` }}
              />
            )
        )}
        {xTicks.map((i, k) => (
          <span
            key={i}
            className={`absolute top-full mt-stack-sm whitespace-nowrap ${k % 2 ? "hidden sm:block" : ""}`}
            style={{
              left: `${x(i)}%`,
              transform: `translateX(${i === 0 ? 0 : i === last ? -100 : -50}%)`,
            }}
          >
            {label(buckets[i]!, true)}
          </span>
        ))}
        {focus && (
          <>
            <div
              aria-hidden
              className="pointer-events-none absolute inset-y-0 border-l border-foreground/50"
              style={{ left: `${x(focus.i)}%` }}
            />
            <div
              aria-hidden
              className="pointer-events-none absolute top-0 z-10 flex flex-col gap-stack-xs rounded-xl border border-border bg-popover p-inset-md text-xs text-popover-foreground shadow-md"
              style={{ left: `${x(focus.i)}%`, transform: `translateX(${-x(focus.i)}%)` }}
            >
              <span className="whitespace-nowrap text-muted-foreground">
                {label(focus.bucket)} UTC
              </span>
              <span className="whitespace-nowrap font-medium">
                {level} · {text(focus)}
              </span>
              <span>{formatNumber(focus.samples)} samples</span>
            </div>
          </>
        )}
        <input
          aria-label="Explore intervals"
          aria-valuetext={`${label(current.bucket)} UTC, ${level} ${text(current)}, ${current.samples} samples`}
          className="absolute inset-0 h-full w-full cursor-crosshair opacity-0"
          max={last}
          min={0}
          type="range"
          value={current.i}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            setHover(null);
          }}
          onKeyDown={() => setHover(null)}
          onChange={(e) => {
            setCursor(e.currentTarget.valueAsNumber);
            setHover(null);
          }}
          onPointerMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();

            setHover(
              Math.max(0, Math.min(last, Math.round(((e.clientX - rect.left) * last) / rect.width)))
            );
          }}
          onPointerLeave={() => setHover(null)}
        />
      </div>
      <details>
        <summary className="organic-focus w-fit cursor-pointer rounded-md py-inset-sm text-xs text-muted-foreground hover:text-foreground">
          {buckets[0]?.includes("T") ? "Hourly" : "Daily"} samples · UTC
        </summary>
        <table className="w-full text-left text-xs tabular-nums">
          <caption className="sr-only">Interval measurements in UTC</caption>
          <thead>
            <tr>
              <th scope="col">Interval</th>
              <th scope="col">{level}</th>
              <th className="text-right" scope="col">
                Samples
              </th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.bucket} className="border-t border-border/60">
                <td className="py-inset-sm">{label(point.bucket)}</td>
                <td>{text(point)}</td>
                <td className="text-right">{formatNumber(point.samples)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
