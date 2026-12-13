"use client";

import type { TelemetrySnapshot } from "@/lib/experiments/jev-typing/telemetry";

import { useEffect, useState } from "react";

import { DASHBOARD_TICK_MS } from "./dashboard";

/** Re-reads telemetry and the frame meter on the dashboard tick; the composer is not involved. */
export function useDashboardTick(snapshot: (now: number) => TelemetrySnapshot | null) {
  const [tick, setTick] = useState<{ now: number; snapshot: TelemetrySnapshot | null }>({
    now: 0,
    snapshot: null,
  });

  useEffect(() => {
    const read = () => {
      const now = performance.now();

      setTick({ now, snapshot: snapshot(now) });
    };

    read();
    const id = window.setInterval(read, DASHBOARD_TICK_MS);

    return () => window.clearInterval(id);
  }, [snapshot]);

  return tick;
}
