import { createRoot } from "react-dom/client";
import { useState } from "react";
import { useRouter } from "next/navigation";

import { sampleRows, sampleDaily, sampleNow } from "./perf-samples";
import { PerformanceDashboard } from "@/app/admin/performance/_components/PerformanceDashboard";
import { PerfSummaryTable } from "@/app/admin/performance/_components/PerfSummaryTable";
import { selectPerformanceRow, VITAL_GUIDES } from "@/lib/perf/dashboard";
import { timeBuckets, type PerfInsight } from "@/lib/perf/insights";
import { parsePerfRange, PERF_RANGES, type PerfSummaryRow } from "@/lib/perf/summary-core";

function sampleInsights(buckets: string[], selected: PerfSummaryRow, sparse: boolean) {
  const group = (dimension: PerfInsight["dimension"], keys: string[], factors: number[]) =>
    keys.flatMap((bucket, i) => {
      if (sparse && dimension === "time" && i === 3) return [];
      const factor = factors[i % factors.length]!;
      const samples =
        Math.floor(selected.samples / keys.length) + Number(i < selected.samples % keys.length);

      if (!samples) return [];
      const scale = (v: number) =>
        Number((v * factor).toFixed(selected.phase === "vital:cls" ? 6 : 0));
      const values = {
        dimension,
        bucket,
        samples: sparse && dimension === "time" && i === 5 ? 2 : samples,
        p50: scale(selected.p50),
        p75: scale(selected.p75),
        p95: scale(selected.p95),
        p99: scale(selected.p99),
        withinBudget: VITAL_GUIDES.has(selected.phase) ? 0.83 : selected.withinBudget,
      };
      return [values as PerfInsight];
    });

  return [
    ...group("time", buckets, [1.28, 1.12, 1.44, 1.02, 0.82, 1.12, 0.98, 0.91]),
    ...group("build", ["0.35.0", "0.35.1"], [1.3, 0.8]),
    ...group("conn", ["4g", "3g", "unknown"], [0.75, 1.38, 1.22]),
    ...group("trigger", ["sidebar-thread", "launcher-card", "link"], [0.81, 1.09, 1.03]),
  ];
}

function Fixture() {
  const [params, setParams] = useState(() => new URLSearchParams(window.location.search));
  const mode = new URLSearchParams(window.location.search).get("mode");
  const router = useRouter();
  // This fixture's router is an in-memory stub. Simulate the page's next RSC result.
  router.push = (href) => setParams(new URL(href, window.location.origin).searchParams);
  const range = parsePerfRange(params.get("range"));
  const rows =
    mode === "empty" || mode === "error" || mode === "pending"
      ? []
      : mode === "legacy"
        ? sampleRows.filter((r) => r.phase !== "vital:cls")
        : mode === "quiet"
          ? sampleRows.map((row) => ({ ...row, samples: 8 }))
          : sampleRows;
  const selected = selectPerformanceRow(rows, Object.fromEntries(params));
  const buckets = timeBuckets(
    range,
    new Date(sampleNow - PERF_RANGES[range]).toISOString(),
    sampleNow
  );

  return (
    <main className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <PerformanceDashboard
        status={mode === "error" || mode === "pending" ? mode : "ok"}
        rows={rows}
        layout={mode === "legacy" ? "pending" : "ok"}
        selected={selected}
        range={range}
        buckets={buckets}
        insights={
          mode === "legacy"
            ? { status: "pending" }
            : {
                status: "ok",
                rows: selected ? sampleInsights(buckets, selected, mode === "sparse") : [],
              }
        }
      >
        {rows.length > 0 ? <PerfSummaryTable rows={rows} daily={sampleDaily} /> : null}
      </PerformanceDashboard>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
