"use client";

import type { VoiceTimingPoint, VoiceTimingSeries } from "@/lib/admin/voice-performance";

import { useId, useState } from "react";

import { PERF_MIN_SAMPLES_P95 } from "@/lib/perf/budgets";
import { PERF_PHASE_LABELS } from "@/lib/perf/journeys";
import { cn } from "@/lib/utils";

const MS_PER_SECOND = 1000;
const countFormat = new Intl.NumberFormat("en");
const secondsFormat = new Intl.NumberFormat("en", { maximumFractionDigits: 2 });

export function duration(ms: number | null) {
  if (ms === null) return "—";

  return ms < MS_PER_SECOND
    ? `${Math.round(ms)} ms`
    : `${secondsFormat.format(ms / MS_PER_SECOND)} s`;
}

function axisTop(maximum: number) {
  const unit = 10 ** Math.floor(Math.log10(Math.max(1, maximum)));

  return ([1, 2, 2.5, 5, 10].find((value) => unit * value >= maximum) ?? 10) * unit;
}

const x = (index: number, count: number) => (100 * (index + 0.5)) / count;
const y = (value: number, max: number) => 100 - (100 * value) / max;

function line(points: VoiceTimingPoint[], key: "p50" | "p95", max: number) {
  return points
    .map((point, index) => {
      const value = point[key];

      if (value === null) return "";
      const command = points[index - 1]?.[key] == null ? "M" : "L";

      return `${command}${x(index, points.length)} ${y(value, max)}`;
    })
    .join(" ");
}

function dateLabel(bucket: number, hourly: boolean, compact = false) {
  const date = new Date(bucket);
  const day = date.toLocaleDateString("en-US", { day: "numeric", month: "short", timeZone: "UTC" });
  const hour = date.toISOString().slice(11, 16);

  if (!hourly) return day;

  return compact ? hour : `${day}, ${hour}`;
}

export function VoiceTimingChart({
  series,
  hourly,
  description,
}: {
  series: VoiceTimingSeries;
  hourly: boolean;
  description: string;
}) {
  const { points, phase } = series;
  const label = PERF_PHASE_LABELS[phase];
  const [selected, select] = useState(() =>
    Math.max(
      0,
      points.findLastIndex((point) => point.samples > 0)
    )
  );
  const cursor = points[selected];
  const max = axisTop(Math.max(...points.map((point) => point.p95 ?? point.p50 ?? 0)));
  const peak = Math.max(1, ...points.map((point) => point.samples));
  const left = `${x(selected, points.length)}%`;
  const titleId = useId();

  return (
    <section
      aria-labelledby={titleId}
      className="grid min-w-0 gap-stack-lg rounded-2xl border border-border bg-card/80 p-inset-lg sm:p-inset-xl"
    >
      <div className="flex flex-wrap items-start justify-between gap-inline-md">
        <div className="grid min-w-0 gap-stack-xs">
          <h2 className="break-words text-lg font-medium tracking-tight" id={titleId}>
            {label}
          </h2>
          <p className="max-w-xl text-xs leading-relaxed text-muted-foreground">{description}</p>
        </div>
        <div className="flex flex-wrap gap-inline-md text-xs text-muted-foreground">
          <span className="flex items-center gap-inline-sm">
            <span aria-hidden className="w-5 border-t-2 border-chart-2" />
            Median
          </span>
          <span className="flex items-center gap-inline-sm">
            <span aria-hidden className="w-5 border-t-2 border-dashed border-chart-1" />
            p95
          </span>
          <span className="flex items-center gap-inline-sm">
            <span aria-hidden className="size-2.5 rounded-sm bg-foreground/40" />
            Events
          </span>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-inline-sm border-y border-border/60 py-inset-md text-xs tabular-nums">
        <time className="text-muted-foreground" dateTime={new Date(cursor.bucket).toISOString()}>
          {dateLabel(cursor.bucket, hourly)} UTC
        </time>
        <div className="flex flex-wrap items-baseline gap-inline-md">
          <span>
            Median <strong className="font-medium">{duration(cursor.p50)}</strong>
          </span>
          <span>
            p95 <strong className="font-medium">{duration(cursor.p95)}</strong>
          </span>
          <span>{countFormat.format(cursor.samples)} events</span>
        </div>
      </div>

      <div className="flex min-w-0 gap-inline-sm pt-stack-xs text-2xs tabular-nums text-muted-foreground">
        <div aria-hidden className="flex h-44 shrink-0 flex-col items-end justify-between sm:h-52">
          {[1, 0.75, 0.5, 0.25, 0].map((fraction) => (
            <span key={fraction} className="leading-none">
              {duration(max * fraction)}
            </span>
          ))}
        </div>
        <div className="grid min-w-0 flex-1 gap-stack-sm">
          <div className="relative grid gap-stack-md rounded-md focus-within:bg-muted/50 focus-within:text-foreground">
            <div aria-hidden className="relative h-44 sm:h-52">
              <svg
                className="absolute inset-0 size-full overflow-visible"
                preserveAspectRatio="none"
                viewBox="0 0 100 100"
              >
                {[0, 25, 50, 75, 100].map((tick) => (
                  <line
                    key={tick}
                    className="text-border"
                    stroke="currentColor"
                    strokeDasharray={tick === 100 ? undefined : "3 4"}
                    vectorEffect="non-scaling-stroke"
                    x1="0"
                    x2="100"
                    y1={tick}
                    y2={tick}
                  />
                ))}
                {(["p95", "p50"] as const).map((key) => (
                  <path
                    key={key}
                    className={key === "p50" ? "text-chart-2" : "text-chart-1"}
                    d={line(points, key, max)}
                    fill="none"
                    stroke="currentColor"
                    strokeDasharray={key === "p95" ? "5 4" : undefined}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth="2"
                    vectorEffect="non-scaling-stroke"
                  />
                ))}
              </svg>
              {(["p95", "p50"] as const).map((key) =>
                points.map((point, index) => {
                  const value = point[key];

                  if (value === null) return null;

                  return (
                    <span
                      key={`${key}-${point.bucket}`}
                      className={cn(
                        "absolute -translate-x-1/2 -translate-y-1/2 rounded-full",
                        key === "p50" ? "bg-chart-2" : "bg-chart-1",
                        index === selected ? "z-10 size-3 border-2 border-card" : "size-1.5"
                      )}
                      style={{ left: `${x(index, points.length)}%`, top: `${y(value, max)}%` }}
                    />
                  );
                })
              )}
            </div>

            <div aria-hidden className="flex h-12 items-end">
              {points.map((point, i) => (
                <div key={point.bucket} className="flex h-full flex-1 items-end justify-center">
                  {point.samples > 0 ? (
                    <span
                      className={cn(
                        "w-2/3 max-w-12 rounded-t-sm",
                        i === selected ? "bg-foreground/65" : "bg-foreground/20"
                      )}
                      style={{ height: `${(100 * point.samples) / peak}%` }}
                    />
                  ) : null}
                </div>
              ))}
            </div>

            <span
              aria-hidden
              className="pointer-events-none absolute inset-y-0 border-l border-foreground/40"
              style={{ left }}
            />
            <input
              aria-label={`Inspect ${label} by ${hourly ? "hour" : "day"}`}
              aria-valuetext={`${dateLabel(cursor.bucket, hourly)} UTC, ${cursor.samples} events, median ${duration(cursor.p50)}, p95 ${duration(cursor.p95)}`}
              className="absolute inset-0 z-20 size-full cursor-crosshair touch-pan-y opacity-0"
              max={points.length - 1}
              min={0}
              step={1}
              type="range"
              value={selected}
              onChange={(event) => select(Number(event.target.value))}
              onPointerMove={(event) => {
                if (event.pointerType !== "mouse" || event.buttons !== 0) return;
                const rect = event.currentTarget.getBoundingClientRect();
                const index = Math.floor(
                  ((event.clientX - rect.left) / rect.width) * points.length
                );

                select(Math.min(points.length - 1, Math.max(0, index)));
              }}
            />
          </div>
          <div aria-hidden className="flex justify-between">
            {[0, Math.floor(points.length / 2), points.length - 1].map((index) => (
              <span key={index}>{dateLabel(points[index].bucket, hourly, true)}</span>
            ))}
          </div>
        </div>
      </div>

      <details className="min-w-0 text-xs">
        <summary className="organic-focus cursor-pointer rounded-md py-inset-sm text-muted-foreground hover:text-foreground">
          {hourly ? "Hourly" : "Daily"} values · p95 requires {PERF_MIN_SAMPLES_P95} events per
          interval
        </summary>
        <table className="w-full text-right tabular-nums">
          <thead className="text-muted-foreground">
            <tr>
              <th className="text-left" scope="col">
                UTC
              </th>
              <th scope="col">Events</th>
              <th scope="col">Median</th>
              <th scope="col">p95</th>
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.bucket} className="border-t border-border">
                <th className="py-inset-sm text-left font-normal" scope="row">
                  {dateLabel(point.bucket, hourly)}
                </th>
                <td>{countFormat.format(point.samples)}</td>
                <td>{duration(point.p50)}</td>
                <td>{duration(point.p95)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </section>
  );
}
