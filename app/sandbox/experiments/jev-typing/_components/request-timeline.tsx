"use client";

import type { DecisionOutcome, TelemetrySnapshot } from "@/lib/experiments/jev-typing/telemetry";

import { useEffect, useLayoutEffect, useRef } from "react";

import {
  LATENCY_SCALE_STEP_MS,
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

const OUTCOME_FILL: Record<DecisionOutcome | "open", string> = {
  ok: "fill-foreground/80",
  stale: "fill-muted-foreground/45",
  error: "fill-destructive",
  aborted: "fill-muted-foreground/20",
  open: "fill-foreground/25",
};
const OUTCOME_BG: Record<DecisionOutcome | "open", string> = {
  ok: "bg-foreground/80",
  stale: "bg-muted-foreground/45",
  error: "bg-destructive",
  aborted: "bg-muted-foreground/20",
  open: "bg-foreground/25",
};

const LEGEND: (DecisionOutcome | "open")[] = ["open", "ok", "stale", "aborted", "error"];

type Record_ = TelemetrySnapshot["recent"][number];

function tooltip(r: Record_, now: number): string {
  const rtt = (r.endedAt ?? now) - r.startedAt;
  const parts = [`#${r.seq} ${r.outcome ?? "open"} ${Math.round(rtt)}ms`, `${r.chars} ch`];

  if (r.serverMs != null) {
    parts.push(
      `net ${Math.max(0, Math.round(rtt - r.serverMs))} · gate ${r.gateMs} · jev ${r.modelMs}`
    );
  }
  if (r.inputTokens != null) parts.push(`${r.inputTokens} in · ${r.outputTokens ?? 0} out tok`);
  if (r.costUsd != null) parts.push(formatUsd(r.costUsd));
  if (r.error) parts.push(r.error);

  return parts.join("\n");
}

/**
 * Requests over the last few seconds, keystrokes on top. Positions are laid out at each
 * dashboard tick; between ticks a rAF loop slides the layer and grows open requests, so the
 * waterfall scrolls every frame without re-rendering React.
 */
function Waterfall({
  snapshot,
  now,
  lanes,
}: {
  snapshot: TelemetrySnapshot | null;
  now: number;
  lanes: number;
}) {
  const layerRef = useRef<SVGGElement>(null);
  const anchorRef = useRef(now);

  anchorRef.current = now;

  const start = now - TIMELINE_WINDOW_MS;
  const x = (t: number) => ((t - start) / TIMELINE_WINDOW_MS) * VIEW_W;
  // Keep a little history past the left edge; it slides out before the next layout.
  const visible = (snapshot?.recent ?? []).filter((r) => (r.endedAt ?? now) >= start - 1_000);
  const placed = assignLanes(visible, now);
  const height = KEY_ROW_H + LANE_GAP + lanes * (LANE_H + LANE_GAP);

  // A fresh layout is already at "now": drop the slide before paint so it never jumps back.
  useLayoutEffect(() => {
    layerRef.current?.setAttribute("transform", "translate(0 0)");
  });

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let frame = requestAnimationFrame(function slide(time) {
      const layer = layerRef.current;

      if (layer) {
        const dx = ((time - anchorRef.current) / TIMELINE_WINDOW_MS) * VIEW_W;

        layer.setAttribute("transform", `translate(${-Math.max(0, dx)} 0)`);
        for (const rect of layer.querySelectorAll<SVGRectElement>("rect[data-open-x]")) {
          const x0 = Number(rect.dataset.openX);

          rect.setAttribute("width", String(Math.max(2, VIEW_W + Math.max(0, dx) - x0)));
        }
      }
      frame = requestAnimationFrame(slide);
    });

    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <svg
      aria-label="Requests over the last six seconds"
      className="w-full overflow-hidden"
      preserveAspectRatio="none"
      role="img"
      // design-guard: allow-next-line prototype one-off (owner, 2026-12-13): chart height follows the in-flight lane count
      style={{ height: `${height}px` }}
      viewBox={`0 0 ${VIEW_W} ${height}`}
    >
      <g ref={layerRef}>
        {(snapshot?.keystrokes ?? [])
          .filter((t) => t >= start - 1_000)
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
          const x0 = x(record.startedAt);
          const open = record.endedAt == null;

          return (
            <rect
              key={record.seq}
              className={OUTCOME_FILL[record.outcome ?? "open"]}
              data-open-x={open ? x0 : undefined}
              height={LANE_H}
              rx={3}
              width={Math.max(2, x(record.endedAt ?? now) - x0)}
              x={x0}
              y={KEY_ROW_H + LANE_GAP + Math.min(lane, lanes - 1) * (LANE_H + LANE_GAP)}
            >
              <title>{tooltip(record, now)}</title>
            </rect>
          );
        })}
      </g>
    </svg>
  );
}

/** Scale ceiling in fixed steps, so it moves rarely and the bars ease when it does. */
function latencyScale(maxMs: number): number {
  return Math.max(
    LATENCY_SCALE_STEP_MS,
    Math.ceil(maxMs / LATENCY_SCALE_STEP_MS) * LATENCY_SCALE_STEP_MS
  );
}

/** Round trip of recent answered decisions, oldest left. Fixed slots, eased heights. */
function LatencyStrip({ snapshot, now }: { snapshot: TelemetrySnapshot | null; now: number }) {
  const answered = (snapshot?.recent ?? [])
    .filter((r) => r.outcome === "ok" || r.outcome === "stale")
    .slice(-LATENCY_STRIP_SAMPLES);
  const rtt = (r: Record_) => (r.endedAt ?? now) - r.startedAt;
  const scale = latencyScale(Math.max(0, ...answered.map(rtt)));
  const p95 = snapshot?.p95Ms ?? null;
  const empty = LATENCY_STRIP_SAMPLES - answered.length;

  return (
    <div aria-label="Round-trip latency of recent decisions" className="relative h-18" role="img">
      <div
        aria-hidden
        className={cn(
          "absolute inset-x-0 border-t border-dashed border-muted-foreground/50",
          "transition-[bottom,opacity] duration-300 ease-out motion-reduce:transition-none",
          p95 == null && "opacity-0"
        )}
        style={{ bottom: `${Math.min(100, ((p95 ?? 0) / scale) * 100)}%` }}
      />
      <div className="flex h-full items-end gap-0.5">
        {answered.map((r) => (
          <div
            key={r.seq}
            className={cn(
              "min-w-0 flex-1 rounded-t-sm",
              "transition-[height] duration-300 ease-out motion-reduce:transition-none",
              OUTCOME_BG[r.outcome ?? "open"]
            )}
            style={{ height: `${(rtt(r) / scale) * 100}%` }}
            title={tooltip(r, now)}
          />
        ))}
        {Array.from({ length: empty }, (_, i) => (
          <div key={`empty-${i}`} className="min-w-0 flex-1" />
        ))}
      </div>
    </div>
  );
}

export function RequestTimeline({
  snapshot,
  now,
  lanes,
}: {
  snapshot: TelemetrySnapshot | null;
  now: number;
  lanes: number;
}) {
  const split = snapshot?.split ?? null;
  const splitTotal = split ? split.networkMs + split.gateMs + split.modelMs : 0;
  const share = (ms: number | undefined) =>
    splitTotal ? `${((ms ?? 0) / splitTotal) * 100}%` : "0%";

  return (
    <div
      className={cn(glass({ border: "all" }), "flex flex-col gap-stack-md rounded-2xl p-inset-md")}
    >
      <Waterfall lanes={lanes} now={now} snapshot={snapshot} />
      <LatencyStrip now={now} snapshot={snapshot} />

      <div className="flex flex-wrap items-center justify-between gap-inline-md font-mono text-2xs tabular-nums text-muted-foreground">
        <div className="flex flex-wrap gap-inline-md">
          {LEGEND.map((key) => (
            <span key={key} className="flex items-center gap-inline-xs">
              <span aria-hidden className={cn("size-2 rounded-xs", OUTCOME_BG[key])} />
              {key}
              {key !== "open" && snapshot ? ` ${snapshot.outcomes[key]}` : ""}
            </span>
          ))}
        </div>
        <span>
          net {formatMs(split?.networkMs)} · gate {formatMs(split?.gateMs)} · jev{" "}
          {formatMs(split?.modelMs)}
        </span>
      </div>
      <div
        aria-hidden
        className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full bg-muted/40"
      >
        {[
          ["bg-muted-foreground/40", split?.networkMs],
          ["bg-muted-foreground/70", split?.gateMs],
          ["bg-foreground/80", split?.modelMs],
        ].map(([color, ms], i) => (
          <div
            key={i}
            className={cn(
              String(color),
              "transition-[width] duration-300 ease-out motion-reduce:transition-none"
            )}
            style={{ width: share(ms as number | undefined) }}
          />
        ))}
      </div>
    </div>
  );
}
