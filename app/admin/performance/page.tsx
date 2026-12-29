import { PerformanceDashboard } from "./_components/PerformanceDashboard";
import { PerfSummaryTable } from "./_components/PerfSummaryTable";

import { requireAdmin } from "@/lib/admin/require-admin";
import { selectPerformanceRow, type PerfFilters } from "@/lib/perf/dashboard";
import { loadPerfInsights, timeBuckets } from "@/lib/perf/insights";
import { loadPerfSummary, parsePerfRange } from "@/lib/perf/summary-core";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

export const metadata = { title: "Performance · Admin" };
export const dynamic = "force-dynamic";

/** Authorize every request, including RSC filter changes, independently of the layout.
 * Only aggregate RPC results may cross the server component boundary. */
export default async function PerformancePage({
  searchParams,
}: {
  searchParams: Promise<PerfFilters>;
}) {
  if (!(await requireAdmin())) return null;

  const filters = await searchParams;
  const range = parsePerfRange(filters.range);
  const now = Date.now();
  const result = await loadPerfSummary(supabaseAdmin, range, now);
  const rows = result.status === "ok" ? result.rows : [];
  const selected = selectPerformanceRow(rows, filters);
  const insights =
    result.status === "ok" && selected
      ? await loadPerfInsights(supabaseAdmin, selected, range, result.since, now)
      : undefined;

  return (
    <PerformanceDashboard
      range={range}
      status={result.status}
      layout={result.status === "ok" ? result.layout : undefined}
      rows={rows}
      selected={selected}
      insights={insights}
      buckets={result.status === "ok" ? timeBuckets(range, result.since, now) : []}
    >
      {result.status === "ok" && rows.length > 0 && (
        <PerfSummaryTable daily={result.daily} rows={rows} />
      )}
    </PerformanceDashboard>
  );
}
