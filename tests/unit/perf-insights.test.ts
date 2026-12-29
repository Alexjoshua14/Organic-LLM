import { describe, expect, mock, test } from "bun:test";

import {
  closestRow,
  metricKey,
  metricTarget,
  percentile,
  performanceHref,
  selectPerformanceRow,
} from "@/lib/perf/dashboard";
import { loadPerfInsights, timeBuckets } from "@/lib/perf/insights";
import { loadPerfSummary, type PerfSummaryRow } from "@/lib/perf/summary-core";

const now = Date.parse("2026-12-29T01:30:00Z");
const since = "2026-12-28T01:30:00.000Z";
const base = {
  journey: "thread-switch",
  phase: "chat:usable",
  kind: "journey",
  route: "/arcadia/[id]",
  device: "mobile",
} as const;
const stats = { samples: 220, p50: 140, p75: 175, p95: 240, p99: 302 };
const row: PerfSummaryRow = { ...base, ...stats, withinBudget: 0.96 };
const raw = { ...stats, within_budget: "0.96" };

describe("Admin performance selectors", () => {
  test("prefers actual Arcadia readiness, keeps mount-only data and individual phases separate", () => {
    const legacy = { ...row, phase: "chat:ready", samples: 10000 };
    const duplicate = { ...row, kind: "phase" as const, samples: 5000 };
    const desktop = { ...row, device: "desktop" as const, samples: 90 };
    const other = { ...row, route: "/chat/[id]" as const, samples: 9000 };
    const rows = [other, legacy, duplicate, desktop, row];
    expect(selectPerformanceRow(rows, {})).toBe(row);
    expect(selectPerformanceRow(rows, { metric: metricKey(legacy) })).toBe(legacy);
    expect(selectPerformanceRow(rows, { metric: metricKey(duplicate) })).toBe(duplicate);
    expect(closestRow([other, desktop], row)).toBe(desktop);
    const f = new URL(performanceHref("30d", desktop), "https://organic.test").searchParams;
    expect(selectPerformanceRow(rows, Object.fromEntries(f))).toBe(desktop);
    expect(selectPerformanceRow(rows, { metric: ["invalid"] })).toBeUndefined();
    expect(selectPerformanceRow(rows, { route: "/chat/secret" })).toBeUndefined();
    expect(selectPerformanceRow([row], { device: "desktop" })).toBeUndefined();
  });

  test("gates thin tails and separates the app budget from web vital reference lines", () => {
    for (const [level, floor] of [
      ["p50", 1],
      ["p75", 4],
      ["p95", 20],
      ["p99", 100],
    ] as const) {
      expect(percentile({ ...stats, samples: floor - 1, withinBudget: 1 }, level)).toBeNull();
      expect(percentile({ ...row, samples: floor }, level)).toBe(row[level]);
    }
    expect(metricTarget(row)).toBe(250);
    const phase = { ...row, kind: "phase" as const };
    expect(metricTarget({ ...phase, phase: "history:ready" })).toBe(250);
    expect(metricTarget({ ...phase, phase: "srv:query" })).toBeNull();
    expect(metricTarget({ ...phase, phase: "vital:lcp" })).toBe(2500);
    expect(metricTarget({ ...phase, phase: "vital:inp" })).toBe(200);
    expect(metricTarget({ ...phase, phase: "vital:cls" })).toBe(0.1);
  });

  test("a 24-hour period uses UTC hours, a 7-day window includes both partial days", () => {
    const hours = timeBuckets("24h", since, now);
    expect(hours).toHaveLength(24);
    expect(hours[0]).toBe("2026-12-28T02");
    expect(hours.at(-1)).toBe("2026-12-29T01");
    const days = timeBuckets("7d", "2026-12-22T01:30:00Z", now);
    expect(days).toHaveLength(8);
    expect(days.at(-1)).toBe("2026-12-29");
  });
});

describe("Performance read boundary", () => {
  test("discard nulls, implausible numbers, unknown phases and metadata", async () => {
    const good = { ...base, ...raw };
    const result = await loadPerfSummary(
      {
        rpc: async (name) => ({
          error: null,
          data:
            name === "perf_summary"
              ? [
                  { ...good, private: "secret" },
                  ...[
                    { samples: null },
                    { p50: null },
                    { p95: "" },
                    { phase: "private-id" },
                    { p99: -1 },
                    { p99: 120001 },
                    { p75: 500 },
                    { within_budget: 1.01 },
                    { samples: 0 },
                    { samples: 1.5 },
                    { p50: false },
                  ].map((change) => ({ ...good, ...change })),
                ]
              : ["private", "2026-11-24", "2026-12-29", "2026-12-31"].map((day) => ({
                  ...good,
                  day,
                })),
        }),
      },
      "24h",
      now
    );
    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.rows).toEqual([row]);
    expect(result.daily).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  test("filtered insight rows always match validated dimensions and the reporting window", async () => {
    const rpc = mock(async (_fn: string, _params: Record<string, unknown>) => ({
      error: null,
      data: [
        ["build", "0.35.0"],
        ["conn", "4g"],
        ["trigger", "link"],
        ["time", "2026-12-29T01"],
        ["conn", "secret"],
        ["trigger", "link:private"],
        ["build", "secret"],
        ["time", "2026-12-29T02"],
        ["time", "2026-12-28T01"],
        ["time", "2026-12-28"],
        ["private", "secret"],
      ].map(([dimension, bucket]) => ({ ...raw, dimension, bucket, user: "secret" })),
    }));
    const result = await loadPerfInsights({ rpc }, row, "24h", since, now);
    expect(rpc).toHaveBeenCalledWith("perf_insights", {
      p_since: since,
      p_until: new Date(now).toISOString(),
      p_hourly: true,
      p_journey: "thread-switch",
      p_kind: "journey",
      p_phase: "chat:usable",
      p_route: "/arcadia/[id]",
      p_device: "mobile",
      p_target: 250,
    });
    expect(result.status === "ok" && result.rows).toHaveLength(4);
    expect(JSON.stringify(result)).not.toContain("secret");
  });

  test("unapplied optional SQL and real failures have different states without leaking diagnostics", async () => {
    const missing = { rpc: async () => ({ error: { code: "PGRST202" }, data: null }) };
    const failed = {
      rpc: async () => {
        throw Error("internal");
      },
    };
    expect(await loadPerfInsights(missing, row, "24h", since, now)).toEqual({ status: "pending" });
    expect(await loadPerfInsights(failed, row, "24h", since, now)).toEqual({ status: "error" });
    expect(await loadPerfSummary(failed, "24h", now)).toEqual({ status: "error" });
  });
});

test("CLS is independent of millisecond summaries, including during rollout", async () => {
  const layout = {
    ...base,
    phase: "vital:cls",
    kind: "phase",
    journey: "load",
    samples: 100,
    p50: 0,
    p75: "0.042",
    p95: "0.1095",
    p99: "1.42",
    within_budget: "0.88",
  };
  const response = (status: string) => ({
    rpc: async (name: string) => {
      if (name === "perf_cls_summary") {
        if (status === "pending") return { data: null, error: { code: "PGRST202" } };
        if (status === "error") throw new Error("no database");
        return {
          data: [
            layout,
            { ...layout, kind: "journey" },
            { ...layout, phase: "vital:ttfb" },
            { ...layout, p99: 101 },
          ],
          error: null,
        };
      }
      return { data: name === "perf_summary" ? [{ ...base, ...raw }, layout] : [], error: null };
    },
  });
  for (const status of ["ok", "pending", "error"]) {
    const result = await loadPerfSummary(response(status), "24h", now);
    if (result.status !== "ok") throw Error("timing query failed");
    expect(result.layout).toBe(status);
    expect(result.rows[0]).toEqual(row);
    expect(result.rows).toHaveLength(status === "ok" ? 2 : 1);
    if (status === "ok")
      expect(result.rows[1]).toMatchObject({
        phase: "vital:cls",
        p50: 0,
        p75: 0.042,
        p95: 0.1095,
        p99: 1.42,
      });
  }
});
