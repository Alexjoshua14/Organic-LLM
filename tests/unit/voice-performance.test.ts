import { describe, expect, mock, test } from "bun:test";

import { initialVoiceMetric, loadVoicePerformance } from "@/lib/admin/voice-performance";
import { PERF_MAX_MS } from "@/lib/perf/events";
import { PERF_DURATIONS } from "@/lib/perf/journeys";
import type { PerfRpcClient } from "@/lib/perf/summary-core";

const PLAYBACK = PERF_DURATIONS.speakPlayback;
const SETUP = PERF_DURATIONS.speakSetup;
const HOUR_MS = 3_600_000;
const DAY_MS = HOUR_MS * 24;

/** Just after a UTC midnight so 24h buckets cross the day boundary. */
const NOW = Date.parse("2026-03-13T00:15:00.000Z");
const HOUR_START = Date.parse("2026-03-12T01:00:00.000Z");
const DAY_START_7 = Date.parse("2026-03-07T00:00:00.000Z");
const DAY_START_30 = Date.parse("2026-02-12T00:00:00.000Z");

function row(
  phase: string,
  bucket: string | null,
  overrides: Partial<{ samples: unknown; p50: unknown; p95: unknown }> = {}
) {
  return {
    phase,
    bucket,
    samples: overrides.samples ?? 40,
    p50: overrides.p50 ?? 100,
    p95: overrides.p95 ?? 200,
  };
}

function client(response: { data: unknown; error: { code?: string } | null }): PerfRpcClient {
  return {
    rpc: mock(async () => response),
  };
}

describe("loadVoicePerformance", () => {
  test("calls only perf_speak_background with p_since and p_hourly for each range", async () => {
    const rpc = mock(async () => ({ data: [], error: null }));
    const c = { rpc };

    await loadVoicePerformance(c, "24h", NOW);
    await loadVoicePerformance(c, "7d", NOW);
    await loadVoicePerformance(c, "30d", NOW);

    expect(rpc).toHaveBeenCalledTimes(3);
    expect(rpc.mock.calls.map(([fn, args]) => [fn, args])).toEqual([
      ["perf_speak_background", { p_since: new Date(HOUR_START).toISOString(), p_hourly: true }],
      ["perf_speak_background", { p_since: new Date(DAY_START_7).toISOString(), p_hourly: false }],
      ["perf_speak_background", { p_since: new Date(DAY_START_30).toISOString(), p_hourly: false }],
    ]);
    for (const [, args] of rpc.mock.calls) {
      expect(Object.keys(args as object).sort()).toEqual(["p_hourly", "p_since"]);
    }
  });

  test("24h/7d/30d bucket grids stay UTC-aligned across the day boundary", async () => {
    const hourBucket = new Date(HOUR_START + 5 * HOUR_MS).toISOString();
    const dayBucket7 = new Date(DAY_START_7 + 2 * DAY_MS).toISOString();
    const dayBucket30 = new Date(DAY_START_30 + 10 * DAY_MS).toISOString();

    const hourly = await loadVoicePerformance(
      client({
        data: [row(PLAYBACK, null), row(PLAYBACK, hourBucket, { samples: 25, p50: 50, p95: 80 })],
        error: null,
      }),
      "24h",
      NOW
    );
    const weekly = await loadVoicePerformance(
      client({
        data: [row(SETUP, null), row(SETUP, dayBucket7, { samples: 30, p50: 60, p95: 90 })],
        error: null,
      }),
      "7d",
      NOW
    );
    const monthly = await loadVoicePerformance(
      client({
        data: [row(PLAYBACK, null), row(PLAYBACK, dayBucket30, { samples: 22, p50: 70, p95: 110 })],
        error: null,
      }),
      "30d",
      NOW
    );

    expect(hourly.status).toBe("ok");
    expect(weekly.status).toBe("ok");
    expect(monthly.status).toBe("ok");
    if (hourly.status !== "ok" || weekly.status !== "ok" || monthly.status !== "ok") return;

    expect(hourly.series[0].points).toHaveLength(24);
    expect(hourly.series[0].points[0].bucket).toBe(HOUR_START);
    expect(hourly.series[0].points[23].bucket).toBe(HOUR_START + 23 * HOUR_MS);
    expect(hourly.series[0].points[5]).toEqual({
      bucket: HOUR_START + 5 * HOUR_MS,
      samples: 25,
      p50: 50,
      p95: 80,
    });
    // First hour is still on the previous UTC calendar day.
    expect(new Date(hourly.series[0].points[0].bucket).toISOString()).toBe(
      "2026-03-12T01:00:00.000Z"
    );
    expect(new Date(hourly.series[0].points[23].bucket).toISOString()).toBe(
      "2026-03-13T00:00:00.000Z"
    );

    expect(weekly.series[0].points).toHaveLength(7);
    expect(weekly.series[0].points.map((p) => p.bucket)).toEqual(
      Array.from({ length: 7 }, (_, i) => DAY_START_7 + i * DAY_MS)
    );
    expect(weekly.series[0].points[2]).toEqual({
      bucket: DAY_START_7 + 2 * DAY_MS,
      samples: 30,
      p50: 60,
      p95: 90,
    });

    expect(monthly.series[0].points).toHaveLength(30);
    expect(monthly.series[0].points[0].bucket).toBe(DAY_START_30);
    expect(monthly.series[0].points[10]).toEqual({
      bucket: DAY_START_30 + 10 * DAY_MS,
      samples: 22,
      p50: 70,
      p95: 110,
    });
  });

  test("coerces PostgREST string numbers and timestamptz values with offsets", async () => {
    const bucketUtc = HOUR_START + 3 * HOUR_MS;
    // Same instant as 2026-03-12T04:00:00.000Z, written with a Pacific offset.
    const offset = "2026-03-11T21:00:00-07:00";

    const result = await loadVoicePerformance(
      client({
        data: [
          {
            phase: PLAYBACK,
            bucket: null,
            samples: "42",
            p50: "100.5",
            p95: "200",
          },
          {
            phase: PLAYBACK,
            bucket: offset,
            samples: "25",
            p50: "55.25",
            p95: "88",
          },
        ],
        error: null,
      }),
      "24h",
      NOW
    );

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.series[0]).toMatchObject({ samples: 42, p50: 100.5, p95: 200 });
    expect(result.series[0].points[3]).toEqual({
      bucket: bucketUtc,
      samples: 25,
      p50: 55.25,
      p95: 88,
    });
    expect(Date.parse(offset)).toBe(bucketUtc);
  });

  test("whole-window percentiles come from the null bucket, never averaged from points", async () => {
    const b0 = new Date(DAY_START_7).toISOString();
    const b1 = new Date(DAY_START_7 + DAY_MS).toISOString();

    const result = await loadVoicePerformance(
      client({
        data: [
          row(PLAYBACK, null, { samples: 100, p50: 120, p95: 240 }),
          row(PLAYBACK, b0, { samples: 40, p50: 10, p95: 20 }),
          row(PLAYBACK, b1, { samples: 40, p50: 900, p95: 1100 }),
        ],
        error: null,
      }),
      "7d",
      NOW
    );

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.series[0]).toMatchObject({ samples: 100, p50: 120, p95: 240 });
    expect(result.series[0].points[0]).toMatchObject({ samples: 40, p50: 10, p95: 20 });
    expect(result.series[0].points[1]).toMatchObject({ samples: 40, p50: 900, p95: 1100 });
    // Average of bucket p50s would be 455 — the window stays on the null-bucket value.
    expect(result.series[0].p50).not.toBe((10 + 900) / 2);
  });

  test("missing buckets stay gaps and p95 is suppressed below 20 samples", async () => {
    const filled = new Date(DAY_START_7 + 3 * DAY_MS).toISOString();

    const result = await loadVoicePerformance(
      client({
        data: [
          row(SETUP, null, { samples: 19, p50: 150, p95: 999 }),
          row(SETUP, filled, { samples: 19, p50: 80, p95: 400 }),
        ],
        error: null,
      }),
      "7d",
      NOW
    );

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.series[0]).toMatchObject({ samples: 19, p50: 150, p95: null });
    expect(result.series[0].points[3]).toEqual({
      bucket: DAY_START_7 + 3 * DAY_MS,
      samples: 19,
      p50: 80,
      p95: null,
    });
    expect(result.series[0].points[0]).toEqual({
      bucket: DAY_START_7,
      samples: 0,
      p50: null,
      p95: null,
    });
    expect(result.series[0].points.filter((p) => p.samples === 0)).toHaveLength(6);
  });

  test("drops unknown metrics and invalid timings instead of rendering them", async () => {
    const goodBucket = new Date(HOUR_START).toISOString();

    const result = await loadVoicePerformance(
      client({
        data: [
          row(PLAYBACK, null, { samples: 40, p50: 100, p95: 200 }),
          row(PLAYBACK, goodBucket, { samples: 25, p50: 40, p95: 60 }),
          row("made-up-metric", null, { samples: 99, p50: 1, p95: 2 }),
          row(SETUP, null, { samples: 40, p50: 300, p95: 100 }), // p95 < p50
          row(PLAYBACK, null, { samples: 0, p50: 1, p95: 2 }), // samples not positive
          row(PLAYBACK, null, { samples: 40, p50: -1, p95: 10 }),
          row(PLAYBACK, null, { samples: 40, p50: 10, p95: PERF_MAX_MS + 1 }),
          row(PLAYBACK, null, { samples: "nope", p50: 10, p95: 20 }),
          row(PLAYBACK, "not-a-timestamptz", { samples: 25, p50: 10, p95: 20 }),
          "garbage",
          null,
        ],
        error: null,
      }),
      "24h",
      NOW
    );

    expect(result.status).toBe("ok");
    if (result.status !== "ok") return;
    expect(result.series.map((s) => s.phase)).toEqual([PLAYBACK]);
    expect(result.series[0]).toMatchObject({ samples: 40, p50: 100, p95: 200 });
    expect(result.series[0].points[0]).toEqual({
      bucket: HOUR_START,
      samples: 25,
      p50: 40,
      p95: 60,
    });
  });

  test("missing migration is pending; other failures and empty payloads stay graceful", async () => {
    for (const code of ["42883", "42P01", "PGRST202", "PGRST205"]) {
      expect(
        await loadVoicePerformance(client({ data: null, error: { code } }), "7d", NOW)
      ).toEqual({
        status: "pending",
      });
    }

    expect(
      await loadVoicePerformance(client({ data: null, error: { code: "XX000" } }), "7d", NOW)
    ).toEqual({
      status: "error",
    });
    expect(
      await loadVoicePerformance(client({ data: { not: "an array" }, error: null }), "7d", NOW)
    ).toEqual({
      status: "error",
    });
    expect(await loadVoicePerformance(client({ data: null, error: null }), "7d", NOW)).toEqual({
      status: "error",
    });
    expect(await loadVoicePerformance(client({ data: [], error: null }), "7d", NOW)).toEqual({
      status: "ok",
      series: [],
    });
    // Rows present but nothing usable → error, not an empty chart pretending to be fine.
    expect(
      await loadVoicePerformance(
        client({
          data: [row("unknown", null), row(PLAYBACK, new Date(DAY_START_7).toISOString())],
          error: null,
        }),
        "7d",
        NOW
      )
    ).toEqual({ status: "error" });
  });
});

describe("initialVoiceMetric", () => {
  const series = [
    {
      phase: SETUP,
      samples: 40,
      p50: 10,
      p95: 20,
      points: [] as { bucket: number; samples: number; p50: number | null; p95: number | null }[],
    },
    {
      phase: PLAYBACK,
      samples: 50,
      p50: 30,
      p95: 40,
      points: [],
    },
    {
      phase: PERF_DURATIONS.speakHandoff,
      samples: 22,
      p50: 50,
      p95: 60,
      points: [],
    },
  ];

  test("honors a requested metric when it is in the series", () => {
    expect(initialVoiceMetric(series, SETUP)?.phase).toBe(SETUP);
    expect(initialVoiceMetric(series, PERF_DURATIONS.speakHandoff)?.phase).toBe(
      PERF_DURATIONS.speakHandoff
    );
  });

  test("defaults to playback, then falls back to the first series entry", () => {
    expect(initialVoiceMetric(series)?.phase).toBe(PLAYBACK);
    expect(initialVoiceMetric(series, "missing")?.phase).toBe(PLAYBACK);
    expect(initialVoiceMetric(series.filter((s) => s.phase !== PLAYBACK))?.phase).toBe(SETUP);
    expect(initialVoiceMetric([])).toBeUndefined();
  });
});
