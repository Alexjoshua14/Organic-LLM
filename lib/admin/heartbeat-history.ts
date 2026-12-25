import { z } from "zod";

import {
  HEARTBEAT_PAGE_SIZE,
  HEARTBEAT_STATUSES,
  HeartbeatDashboardSchema,
  type HeartbeatDashboardData,
} from "./heartbeat-telemetry";

const count = z.number().int().nonnegative();
const metric = z.number().finite().nonnegative();
const rollup = z.object({
  hour_start: z.string(),
  status: z.enum(HEARTBEAT_STATUSES),
  model_id: z.string(),
  run_count: count,
  evaluation_count: count,
  input_tokens_samples: count,
  input_tokens_sum: metric,
  output_tokens_samples: count,
  output_tokens_sum: metric,
  cost_samples: count,
  cost_usd_sum: metric,
  working_subagent_samples: count,
  working_subagent_sum: metric,
  working_subagent_max: metric.nullable(),
  snapshot_chars_samples: count,
  snapshot_chars_sum: metric,
  snapshot_duration_samples: count,
  snapshot_duration_ms_sum: metric,
});
const poll = HeartbeatDashboardSchema.shape.runs.element.extend({
  evaluation_attempted: z.boolean(),
});

// Match PostgreSQL percentile_cont, including interpolation for an even number of samples.
function distribution(values: number[]) {
  values.sort((a, b) => a - b);

  return (fraction: number) => {
    if (!values.length) return null;
    const position = fraction * (values.length - 1);
    const lower = Math.floor(position);
    const a = values[lower];

    return a + (values[Math.ceil(position)] - a) * (position - lower);
  };
}

function measurement() {
  let total = 0;
  let samples = 0;

  return {
    add(value: number | null, measured = 1) {
      if (value === null || !measured) return;
      total += value;
      samples += measured;
    },
    get samples() {
      return samples;
    },
    get sum() {
      return samples ? total : null;
    },
    get mean() {
      return samples ? total / samples : null;
    },
  };
}

/** Fold pages into totals without keeping their rows, owner IDs or prompt text. */
export function heartbeatHistory(offset: number) {
  const input = measurement();
  const output = measurement();
  const working = measurement();
  const chars = measurement();
  const collection = measurement();
  const cost = measurement();
  const jevInput = measurement();
  const inputs: number[] = [];
  const durations: number[] = [];
  const latencies: number[] = [];
  const statuses = new Map<(typeof HEARTBEAT_STATUSES)[number], number>();
  const runs: HeartbeatDashboardData["runs"] = [];
  let individual = 0;
  let archived = 0;
  let evaluations = 0;
  let workingMax: number | null = null;
  let since: string | null = null;

  function observe(
    status: (typeof HEARTBEAT_STATUSES)[number],
    amount: number,
    date: string,
    max: number | null
  ) {
    statuses.set(status, (statuses.get(status) ?? 0) + amount);
    if (max !== null) workingMax = Math.max(workingMax ?? 0, max);
    if (since === null || Date.parse(date) < Date.parse(since)) since = date;
  }

  return {
    poll(record: unknown) {
      const { evaluation_attempted, ...row } = poll.parse(record);

      if (individual >= offset && runs.length < HEARTBEAT_PAGE_SIZE) runs.push(row);
      individual++;
      observe(row.status, 1, row.started_at, row.working_subagent_count);
      if (evaluation_attempted) evaluations++;
      if (row.input_tokens !== null) inputs.push(row.input_tokens);
      if (row.duration_ms !== null) durations.push(row.duration_ms);
      if (row.evaluation_duration_ms !== null) latencies.push(row.evaluation_duration_ms);
      input.add(row.input_tokens);
      output.add(row.output_tokens);
      working.add(row.working_subagent_count);
      chars.add(row.snapshot_chars);
      collection.add(row.snapshot_duration_ms);
      cost.add(row.cost_usd);
      if (row.model_id === "typesafe-ai/jev") jevInput.add(row.input_tokens);
    },
    rollup(record: unknown) {
      const row = rollup.parse(record);

      archived += row.run_count;
      observe(row.status, row.run_count, row.hour_start, row.working_subagent_max);
      evaluations += row.evaluation_count;
      input.add(row.input_tokens_sum, row.input_tokens_samples);
      output.add(row.output_tokens_sum, row.output_tokens_samples);
      working.add(row.working_subagent_sum, row.working_subagent_samples);
      chars.add(row.snapshot_chars_sum, row.snapshot_chars_samples);
      collection.add(row.snapshot_duration_ms_sum, row.snapshot_duration_samples);
      cost.add(row.cost_usd_sum, row.cost_samples);
      if (row.model_id === "typesafe-ai/jev")
        jevInput.add(row.input_tokens_sum, row.input_tokens_samples);
    },
    result(): HeartbeatDashboardData {
      const tokens = distribution(inputs);
      const duration = distribution(durations);
      const latency = distribution(latencies);

      return {
        history: { individual, archived, since },
        summary: {
          runs: individual + archived,
          evaluations,
          notable: statuses.get("notable") ?? 0,
          errors: statuses.get("error") ?? 0,
          input_tokens: input.sum,
          output_tokens: output.sum,
          token_samples: input.samples,
          input_avg: input.mean,
          input_p50: tokens(0.5),
          input_p95: tokens(0.95),
          input_max: tokens(1),
          duration_p50: duration(0.5),
          duration_p95: duration(0.95),
          evaluation_p50: latency(0.5),
          evaluation_p95: latency(0.95),
          working_avg: working.mean,
          working_max: workingMax,
          working_samples: working.samples,
          snapshot_chars_avg: chars.mean,
          snapshot_duration_avg: collection.mean,
          reported_cost: cost.sum,
          cost_samples: cost.samples,
          // Same historical estimate as the fixed-window reporting function.
          jev_estimated_cost: jevInput.sum === null ? null : (jevInput.sum * 0.04) / 1_000_000,
          jev_estimate_samples: jevInput.samples,
        },
        runs,
        statuses: Array.from(statuses, ([status, runs]) => ({ status, runs })).sort(
          (a, b) => b.runs - a.runs || a.status.localeCompare(b.status)
        ),
      };
    },
  };
}
