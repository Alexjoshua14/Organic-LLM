"use client";

import type { DecisionOutcome, TelemetrySnapshot } from "@/lib/experiments/jev-typing/telemetry";

import {
  LATENCY_STRIP_SAMPLES,
  TIMELINE_WINDOW_MS,
  assignLanes,
  formatMs,
  formatUsd,
} from "../_lib/dashboard";

import { glass } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

/** SVG user units; the chart scales to its container. */
const VIEW_W = 1000;
const LANE_H = 14;
const LANE_GAP = 4;
const KEY_ROW_H = 10;
const STRIP_H = 72;
const MIN_LANES = 3;

const OUTCOME_CLASS: Record<DecisionOutcome | "open", string> = {
  ok: "fill-foreground/80",
  stale: "fill-muted-foreground/45",
  error: "fill-destructive",
  aborted: "fill-muted-foreground/20",
  open: "fill-foreground/25",
};

const LEGEND: (DecisionOutcome | "open")[] = ["open", "ok", "stale", "aborted", "error"];

function tooltip(r: TelemetrySnapshot["recent"][number], now: number): string {
  const rtt = (r.endedAt ?? now) - r.startedAt;
  const parts = [`#${r.seq} ${r.outcome ?? "open"} ${Math.round(rtt)}ms`, `${r.chars} ch`];

  if (r.serverMs != null) {
    parts.push(
      `net ${Math.max(0, Math.round(rtt - r.serverMs))} · gate ${r.gateMs} · jev ${r.modelMs}`
    );
  }
  if (r.costUsd != null) parts.push(formatUsd(r.costUsd));
  if (r.error) parts.push(r.error);

  return parts.join("\n");
}

/** Waterfall of requests over the last few seconds, keystrokes on top, plus a latency strip. */
export function RequestTimeline({
  snapshot,
  now,
}: {
  snapshot: TelemetrySnapshot | null;
  now: number;
}) {
  const start = now - TIMELINE_WINDOW_MS;
  const x = (t: number) => ((t - start) / TIMELINE_WINDOW_MS) * VIEW_W;
  const visible = (snapshot?.recent ?? []).filter((r) => (r.endedAt ?? now) >= start);
  const placed = assignLanes(visible, now);
  const lanes = Math.max(MIN_LANES, ...placed.map((p) => p.lane + 1));
  const waterfallH = KEY_ROW_H + LANE_GAP + lanes * (LANE_H + LANE_GAP);

  const answered = (snapshot?.recent ?? [])
    .filter((r) => r.outcome === "ok" || r.outcome === "stale")
    .slice(-LATENCY_STRIP_SAMPLES);
  const maxMs = Math.max(1, ...answered.map((r) => (r.endedAt ?? now) - r.startedAt));
  const p95 = snapshot?.p95Ms ?? null;
  const y = (ms: number) => STRIP_H - (ms / maxMs) * (STRIP_H - LANE_GAP);
  const step = VIEW_W / LATENCY_STRIP_SAMPLES;
  const split = snapshot?.split ?? null;
  const splitTotal = split ? split.networkMs + split.gateMs + split.modelMs : 0;

  return (
    <div
      className={cn(glass({ border: "all" }), "flex flex-col gap-stack-md rounded-2xl p-inset-md")}
    >
      <svg
        aria-label="Requests over the last six seconds"
        className="w-full"
        preserveAspectRatio="none"
        role="img"
        viewBox={`0 0 ${VIEW_W} ${waterfallH}`}
        style={{ height: `${waterfallH}px` }}
      >
        {(snapshot?.keystrokes ?? [])
          .filter((t) => t >= start)
          .map((t) => (
            <rect
              key={t}
              className="fill-muted-foreground/60"
              height={KEY_ROW_H}
              width={2}
              x={x(t)}
              y={0}
            />
          ))}
        {placed.map(({ record, lane }) => {
          const x0 = Math.max(0, x(record.startedAt));
          const x1 = x(record.endedAt ?? now);

          return (
            <rect
              key={record.seq}
              className={OUTCOME_CLASS[record.outcome ?? "open"]}
              height={LANE_H}
              rx={3}
              width={Math.max(2, x1 - x0)}
              x={x0}
              y={KEY_ROW_H + LANE_GAP + lane * (LANE_H + LANE_GAP)}
            >
              <title>{tooltip(record, now)}</title>
            </rect>
          );
        })}
      </svg>

      <svg
        aria-label="Round-trip latency of recent decisions"
        className="w-full"
        preserveAspectRatio="none"
        role="img"
        viewBox={`0 0 ${VIEW_W} ${STRIP_H}`}
        style={{ height: `${STRIP_H}px` }}
      >
        {p95 != null ? (
          <line
            className="stroke-muted-foreground/50"
            strokeDasharray="6 6"
            strokeWidth={1}
            vectorEffect="non-scaling-stroke"
            x1={0}
            x2={VIEW_W}
            y1={y(p95)}
            y2={y(p95)}
          />
        ) : null}
        {answered.map((r, i) => {
          const ms = (r.endedAt ?? now) - r.startedAt;

          return (
            <rect
              key={r.seq}
              className={OUTCOME_CLASS[r.outcome ?? "open"]}
              height={STRIP_H - y(ms)}
              rx={2}
              width={Math.max(2, step - 2)}
              x={i * step}
              y={y(ms)}
            >
              <title>{tooltip(r, now)}</title>
            </rect>
          );
        })}
      </svg>

      <div className="flex flex-wrap items-center justify-between gap-inline-md font-mono text-2xs tabular-nums text-muted-foreground">
        <div className="flex flex-wrap gap-inline-md">
          {LEGEND.map((key) => (
            <span key={key} className="flex items-center gap-inline-xs">
              <svg aria-hidden className="size-2" viewBox="0 0 8 8">
                <rect className={OUTCOME_CLASS[key]} height={8} rx={2} width={8} />
              </svg>
              {key}
              {key !== "open" && snapshot ? ` ${snapshot.outcomes[key]}` : ""}
            </span>
          ))}
        </div>
        <span>
          {split
            ? `net ${formatMs(split.networkMs)} · gate ${formatMs(split.gateMs)} · jev ${formatMs(split.modelMs)}`
            : "max " + formatMs(answered.length ? maxMs : null)}
        </span>
      </div>
      {split && splitTotal > 0 ? (
        <div aria-hidden className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full">
          <div
            className="bg-muted-foreground/40"
            style={{ width: `${(split.networkMs / splitTotal) * 100}%` }}
          />
          <div
            className="bg-muted-foreground/70"
            style={{ width: `${(split.gateMs / splitTotal) * 100}%` }}
          />
          <div
            className="bg-foreground/80"
            style={{ width: `${(split.modelMs / splitTotal) * 100}%` }}
          />
        </div>
      ) : null}
    </div>
  );
}
