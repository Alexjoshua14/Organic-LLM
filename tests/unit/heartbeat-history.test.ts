import { expect, test } from "bun:test";

import { heartbeatDashboardFixture } from "../fixtures/heartbeat-dashboard";

import { heartbeatHistory } from "@/lib/admin/heartbeat-history";
import { HeartbeatDashboardSchema } from "@/lib/admin/heartbeat-telemetry";

const poll = {
  ...heartbeatDashboardFixture.runs[0],
  evaluation_attempted: true,
  input_tokens: 100,
  output_tokens: null,
  cost_usd: null,
  owner_id: "private",
  thread_id: "private",
};
const group = {
  hour_start: "2025-06-01T01:00:00Z",
  status: "notable",
  model_id: "typesafe-ai/jev",
  run_count: 12,
  evaluation_count: 3,
  input_tokens_samples: 2,
  input_tokens_sum: 800,
  output_tokens_samples: 1,
  output_tokens_sum: 0,
  cost_samples: 1,
  cost_usd_sum: 0.004,
  working_subagent_samples: 4,
  working_subagent_sum: 10,
  working_subagent_max: 5,
  snapshot_chars_samples: 0,
  snapshot_chars_sum: 0,
  snapshot_duration_samples: 0,
  snapshot_duration_ms_sum: 0,
  owner_id: "private",
};

test("hourly history contributes weighted counts and measured zeroes without inventing samples", () => {
  const history = heartbeatHistory(0);
  history.poll(poll);
  history.rollup(group);
  const result = HeartbeatDashboardSchema.parse(history.result());
  expect(result.history).toEqual({ individual: 1, archived: 12, since: group.hour_start });
  expect(result.summary).toMatchObject({
    runs: 13,
    evaluations: 4,
    notable: 12,
    token_samples: 3,
    input_tokens: 900,
    input_avg: 300,
    input_max: 100,
    input_p95: 100,
    output_tokens: 0,
    reported_cost: 0.004,
    cost_samples: 1,
    working_avg: 2.4,
    working_max: 5,
    working_samples: 5,
    snapshot_duration_avg: poll.snapshot_duration_ms,
    jev_estimate_samples: 3,
  });
  expect(result.summary.jev_estimated_cost).toBeCloseTo((900 * 0.04) / 1_000_000, 10);
  expect(result.runs).toHaveLength(1);
  expect(JSON.stringify(result)).not.toContain("private");
  expect(result.statuses[0]).toEqual({ status: "notable", runs: 12 });
});

test("archived-only output has no invented individual polls, peaks or percentiles", () => {
  const history = heartbeatHistory(0);
  history.rollup(group);
  const result = history.result();
  expect(result.runs).toHaveLength(0);
  expect(result.summary).toMatchObject({
    runs: 12,
    input_p50: null,
    input_p95: null,
    duration_p50: null,
    evaluation_p95: null,
    input_max: null,
    snapshot_chars_avg: null,
  });
  expect(() => history.rollup({ ...group, run_count: -1 })).toThrow();
});

test("paging never scopes the totals and nulls are excluded from continuous percentiles", () => {
  const history = heartbeatHistory(50);
  for (let i = 0; i < 51; i++) history.poll({ ...poll, input_tokens: i < 2 ? i * 50 : null });
  const result = history.result();
  expect(result.runs).toHaveLength(1);
  expect(result.summary).toMatchObject({
    runs: 51,
    token_samples: 2,
    input_avg: 25,
    input_p50: 25,
    input_p95: 47.5,
    output_tokens: null,
    reported_cost: null,
  });
});
