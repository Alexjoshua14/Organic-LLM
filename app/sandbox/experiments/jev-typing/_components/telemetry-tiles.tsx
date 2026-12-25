"use client";

import type { ReactNode } from "react";
import type { TelemetrySnapshot } from "@/lib/experiments/jev-typing/telemetry";
import type { FrameMeter } from "../_lib/use-frame-meter";

import { useEffect, useRef, useState } from "react";

import {
  COST_COUNT_MS,
  COST_RETARGET_MS,
  MICRO_USD,
  formatMs,
  formatPct,
  formatUsd,
} from "../_lib/dashboard";

import { glass } from "@/components/design-system/primitives";
import { Flipboard } from "@/components/molecules/flipboard/flipboard";
import { cn } from "@/lib/utils";

const SECONDS_PER_HOUR = 3_600;

function Tile({
  label,
  value,
  sub,
  alert,
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  alert?: boolean;
}) {
  return (
    <div className={cn(glass({ border: "all" }), "min-w-0 rounded-xl p-inset-sm")}>
      <div className="text-2xs uppercase tracking-wide text-muted-foreground">{label}</div>
      <div
        className={cn(
          "truncate font-mono text-lg tabular-nums",
          alert ? "text-destructive" : "text-foreground"
        )}
      >
        {value}
      </div>
      <div className="h-4 truncate font-mono text-2xs tabular-nums text-muted-foreground">
        {sub}
      </div>
    </div>
  );
}

/** Session cost, counted up with Flipboard from its last value. Retargets at most every 500 ms. */
function CostCounter({ usd }: { usd: number }) {
  const latest = useRef(usd);
  const [steps, setSteps] = useState({ from: 0, to: Math.round(usd * MICRO_USD) });

  latest.current = usd;

  useEffect(() => {
    const id = window.setInterval(() => {
      const to = Math.round(latest.current * MICRO_USD);

      setSteps((prev) => (prev.to === to ? prev : { from: prev.to, to }));
    }, COST_RETARGET_MS);

    return () => window.clearInterval(id);
  }, []);

  return (
    <Flipboard
      durationMs={COST_COUNT_MS}
      format={(micros) => formatUsd(micros / MICRO_USD)}
      startNumber={steps.from}
      targetNumber={steps.to}
    />
  );
}

export function TelemetryTiles({
  snapshot,
  frame,
}: {
  snapshot: TelemetrySnapshot | null;
  frame: FrameMeter;
}) {
  const s = snapshot;
  const perSec = s?.costPerSecUsd ?? null;
  const errors = s ? s.outcomes.error : 0;

  return (
    <div className="grid grid-cols-2 gap-inline-sm sm:grid-cols-4 xl:grid-cols-8">
      <Tile
        alert={frame.fps > 0 && frame.fps < 50}
        label="FPS"
        sub={`${frame.longFrames} long · key ${frame.inputMaxMs == null ? "<16" : Math.round(frame.inputMaxMs)}ms`}
        value={frame.fps}
      />
      <Tile
        label="DPS"
        sub={`${s?.inFlight ?? 0} open · ${s?.cacheHits ?? 0} cached · ${
          s?.callsPerKey == null ? "—" : s.callsPerKey.toFixed(2)
        }/key`}
        value={s?.dps ?? 0}
      />
      <Tile label="Mean" sub={`p50 ${formatMs(s?.p50Ms)}`} value={formatMs(s?.meanMs)} />
      <Tile label="P95" value={formatMs(s?.p95Ms)} />
      <Tile label="P99" value={formatMs(s?.p99Ms)} />
      <Tile
        alert={errors > 0}
        label="Success"
        sub={s ? `${s.completed}/${s.dispatched}${errors ? ` · ${errors} err` : ""}` : null}
        value={formatPct(s?.successRate ?? null)}
      />
      <Tile
        label="Cost"
        sub={
          s?.costPerDecisionUsd == null
            ? s
              ? `${(s.activeMs / 1000).toFixed(1)}s active`
              : null
            : `${formatUsd(s.costPerDecisionUsd)}/dec${
                s.tokens
                  ? ` · ${Math.round(s.tokens.input)}+${Math.round(s.tokens.output)} tok`
                  : ""
              }`
        }
        value={<CostCounter usd={s?.totalCostUsd ?? 0} />}
      />
      <Tile
        label="$/s"
        sub={perSec == null ? null : `${formatUsd(perSec * SECONDS_PER_HOUR)}/h`}
        value={perSec == null ? "—" : formatUsd(perSec)}
      />
    </div>
  );
}
