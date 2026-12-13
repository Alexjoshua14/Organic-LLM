import { VoiceDashboard, VoiceHeading } from "./voice-dashboard";
import { VoiceWaterfall } from "./voice-waterfall";

import { requireAdmin } from "@/lib/admin/require-admin";
import { initialVoiceMetric, loadVoicePerformance } from "@/lib/admin/voice-performance";
import { parsePerfRange } from "@/lib/perf/summary-core";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

export const metadata = { title: "Voice performance · Admin" };
export const dynamic = "force-dynamic";

const RANGE_LABELS = { "24h": "24 hours", "7d": "7 days", "30d": "30 days" } as const;

export default async function VoicePerformancePage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string; phase?: string }>;
}) {
  if (!(await requireAdmin())) return null;

  const params = await searchParams;
  const range = parsePerfRange(params.range);
  const result = await loadVoicePerformance(supabaseAdmin, range);
  const series = result.status === "ok" ? result.series : [];
  const initial = initialVoiceMetric(series, params.phase);

  return (
    <div className="grid min-w-0 gap-stack-2xl">
      {!initial ? <VoiceHeading range={range} /> : null}

      {result.status === "pending" ? (
        <p className="rounded-xl border border-border p-inset-lg text-sm text-muted-foreground">
          Apply <code className="break-all">docs/migrations/perf_speak_background.sql</code> to
          collect voice timings.
        </p>
      ) : result.status === "error" ? (
        <p className="text-sm text-destructive">
          Could not load voice timings. Try again in a moment.
        </p>
      ) : initial ? (
        <VoiceDashboard
          key={`${range}-${initial.phase}`}
          range={range}
          initialPhase={initial.phase}
          series={series}
        />
      ) : (
        <p className="rounded-xl border border-border p-inset-lg text-sm text-muted-foreground">
          No shared timings in the last {RANGE_LABELS[range]}. Measurements appear after someone who
          shares anonymous performance data uses background listening.
        </p>
      )}

      <VoiceWaterfall />

      <p className="max-w-3xl text-xs leading-relaxed text-muted-foreground">
        Only people who share anonymous timings contribute to the aggregate charts. Counts represent
        events. Times are grouped by the UTC hour of receipt. Audio, transcripts, tool inputs,
        account and session IDs stay out of these reports.
      </p>
    </div>
  );
}
