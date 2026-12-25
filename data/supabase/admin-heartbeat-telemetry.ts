import "server-only";

import type { HeartbeatDashboardQuery } from "@/lib/admin/heartbeat-telemetry";

import { heartbeatHistory } from "@/lib/admin/heartbeat-history";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

export async function readAdminHeartbeatTelemetry(
  query: HeartbeatDashboardQuery
): Promise<unknown> {
  if (query.hours === "all") return readHistory(query);
  const { data, error } = await supabaseAdmin
    .rpc("read_admin_heartbeat_telemetry", {
      p_hours: query.hours,
      p_status: query.status,
      p_offset: query.offset,
      p_until: query.until,
    })
    .abortSignal(AbortSignal.timeout(10_000));

  if (error) throw new Error("Heartbeat telemetry read failed");

  return data;
}

// The reporting function handles fixed windows. Older databases already preserve
// hourly counts and sums, so All time needs no new grants or schema changes.
const rawColumns: string =
  "id,started_at,status,stage,subagent_count,working_subagent_count,duration_ms,evaluation_attempted,evaluation_duration_ms,snapshot_chars,snapshot_duration_ms,input_tokens,output_tokens,cost_usd,event_count,model_id,provider,error_code";
const hourlyColumns: string =
  "hour_start,status,model_id,run_count,evaluation_count,input_tokens_samples,input_tokens_sum,output_tokens_samples,output_tokens_sum,cost_samples,cost_usd_sum,working_subagent_samples,working_subagent_sum,working_subagent_max,snapshot_chars_samples,snapshot_chars_sum,snapshot_duration_samples,snapshot_duration_ms_sum";

async function readHistory(query: HeartbeatDashboardQuery) {
  const history = heartbeatHistory(query.offset);
  const signal = AbortSignal.timeout(10_000);
  const chunk = 1_000;

  function rows(archived: boolean, head = false) {
    let read = supabaseAdmin
      .from(archived ? "heartbeat_runs_hourly" : "heartbeat_runs")
      .select(archived ? hourlyColumns : rawColumns, { count: "exact", head })
      .lt(archived ? "hour_start" : "started_at", query.until);

    if (query.status !== "all") read = read.eq("status", query.status);

    return read;
  }
  async function fold(archived: boolean) {
    let offset = 0;
    let expected;

    do {
      // The complete sort key breaks ties even when several owners reported the
      // same outcome during an hour. No owner or conversation ID is selected.
      const read = rows(archived);

      if (archived) {
        for (const key of [
          "hour_start",
          "owner_id",
          "status",
          "stage",
          "model_id",
          "provider",
          "error_code",
        ])
          read.order(key);
      } else {
        read.order("started_at", { ascending: false }).order("id", { ascending: false });
      }
      const { data, error, count } = await read
        .range(offset, offset + chunk - 1)
        .abortSignal(signal);

      if (
        error ||
        !data ||
        count === null ||
        (expected !== undefined && count !== expected) ||
        (!data.length && offset < count)
      )
        throw new Error("Incomplete heartbeat history");
      expected = count;
      data.forEach(archived ? history.rollup : history.poll);
      offset += data.length;
    } while (offset < expected);

    return offset;
  }
  const rawCount = await fold(false);

  await fold(true);
  // Compaction atomically moves polls between tables. Never count the same poll
  // twice when that happens during a paged read.
  const { error, count } = await rows(false, true).abortSignal(signal);

  if (error || count !== rawCount) throw new Error("Heartbeat history changed during read");

  return history.result();
}
