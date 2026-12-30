import type { Sample, Scenario } from "../helpers/arcadia-load-budget";

import { describe, expect, test } from "bun:test";

import { THREAD_IDS } from "../fixtures/arcadia-load-threads";
import {
  ARCADIA_BUDGET_MS,
  NETWORK_ROUND_TRIP_MS,
  SAMPLE_COUNT,
  SCENARIOS,
  assess,
  budgetTarget,
  checkLoads,
} from "../helpers/arcadia-load-budget";

const samples = (ms: number) => Array.from({ length: SAMPLE_COUNT }, () => ({ ms }));
function measurements() {
  return Object.fromEntries(
    SCENARIOS.map(({ id, stage }) => [
      id,
      samples(140).map((sample) => {
        if (stage === "network")
          return {
            ...sample,
            responseMs: NETWORK_ROUND_TRIP_MS + 5,
            streamMs: NETWORK_ROUND_TRIP_MS + 3,
            unlockedMs: 130,
          };
        if (["composer", "transcript", "fresh"].includes(stage))
          return { ...sample, firstPaintMs: 120 };
        return sample;
      }),
    ])
  ) as Record<Scenario, Sample[]>;
}

describe("Arcadia load budget", () => {
  test("the status required by main still depends on both suites", async () => {
    const workflow = Bun.YAML.parse(await Bun.file(".github/workflows/test.yml").text());

    expect(workflow).toMatchObject({
      on: { pull_request: { branches: expect.arrayContaining(["develop", "main"]) } },
      jobs: {
        "unit-and-integration": {
          name: "Unit & integration",
          needs: expect.arrayContaining(["test-suite", "arcadia-load"]),
          // Otherwise a failed dependency skips the required check.
          if: "${{ always() }}",
        },
        "arcadia-load": {
          steps: expect.arrayContaining([
            expect.objectContaining({ run: "bun run test:arcadia-speed" }),
          ]),
        },
      },
    });
  });

  test("uses the PR destination, including develop to main, and the ref for a push", () => {
    expect(budgetTarget({ GITHUB_BASE_REF: "main", GITHUB_REF_NAME: "develop" })).toBe("main");
    expect(budgetTarget({ GITHUB_BASE_REF: "develop", GITHUB_REF_NAME: "123/merge" })).toBe(
      "develop"
    );
    expect(budgetTarget({ GITHUB_BASE_REF: "", GITHUB_REF_NAME: "main" })).toBe("main");
    expect(budgetTarget({})).toBe("develop");
    expect(() => budgetTarget({ GITHUB_ACTIONS: "true" })).toThrow();
  });

  test("a single noisy measurement cannot fail the median, and the boundary is inclusive", () => {
    const times = samples(ARCADIA_BUDGET_MS);

    times[0].ms *= 3;
    expect(assess(times, "main").verdict).toBe("pass");
    expect(assess(samples(ARCADIA_BUDGET_MS + 0.01), "main").verdict).toBe("error");
  });

  test("a slow component warns on develop and independently fails main", () => {
    const results = measurements();

    results.composer = results.composer.map((sample) => ({ ...sample, ms: ARCADIA_BUDGET_MS + 1 }));
    const dev = checkLoads(results, "develop");
    const main = checkLoads(results, "main");

    expect(dev.failed).toBe(false);
    expect(dev.rows.filter((row) => row.verdict === "warning").map((row) => row.id)).toEqual([
      "composer",
    ]);
    expect(main.failed).toBe(true);
    expect(main.rows.filter((row) => row.verdict === "error").map((row) => row.id)).toEqual([
      "composer",
    ]);
  });

  test("a fresh document must both paint and become ready within budget in the same trial", () => {
    const results = measurements();
    const slow = ARCADIA_BUDGET_MS + 1;

    // Either separate median would pass. Six of nine trials actually missed the deadline.
    results.fresh = results.fresh.map((sample, i) => ({
      ms: i < 3 ? slow : sample.ms,
      firstPaintMs: i >= 6 ? slow : sample.firstPaintMs,
    }));
    const row = checkLoads(results, "main").rows.find(({ id }) => id === "fresh");

    expect(row).toMatchObject({ ms: slow, readyMs: 140, firstPaintMs: 120, verdict: "error" });
    expect(checkLoads(results, "develop").failed).toBe(false);
  });

  test("a fresh document cannot silently skip the paint measurement", () => {
    for (const firstPaintMs of [undefined, 0, NaN, Infinity]) {
      const results = measurements();

      results.fresh[0].firstPaintMs = firstPaintMs;
      expect(() => checkLoads(results, "develop")).toThrow();
    }
  });

  test("the delayed switch gets the same total budget, including page preparation and transport", () => {
    const results = measurements();

    results.network = results.network.map((sample) => ({ ...sample, ms: ARCADIA_BUDGET_MS + 1 }));
    expect(checkLoads(results, "main").failed).toBe(true);
    expect(checkLoads(results, "develop").failed).toBe(false);
  });

  test("a delayed switch also fails if sending stays locked after the reply is visible", () => {
    const results = measurements();

    results.network = results.network.map((sample) => ({
      ...sample,
      unlockedMs: ARCADIA_BUDGET_MS + 1,
    }));
    expect(checkLoads(results, "main").failed).toBe(true);
    expect(checkLoads(results, "develop").rows.find(({ id }) => id === "network")?.verdict).toBe(
      "warning"
    );
  });

  test("each thread has its own data and fresh budget, with a unique output file for every case", () => {
    expect(new Set(SCENARIOS.map(({ id }) => id)).size).toBe(SCENARIOS.length);
    for (const stage of ["data", "fresh"]) {
      expect(
        SCENARIOS.filter((entry) => entry.stage === stage).map(({ thread }) => thread)
      ).toEqual(THREAD_IDS);
    }
  });

  test("no fast history can mask a single slow one or a missing sample", () => {
    for (const { id, stage } of SCENARIOS) {
      const results = measurements();

      results[id] = results[id].map((sample) => ({ ...sample, ms: ARCADIA_BUDGET_MS + 1 }));
      const dev = checkLoads(results, "develop");
      const main = checkLoads(results, "main");

      expect(dev.failed).toBe(false);
      expect(dev.rows.filter((row) => row.verdict === "warning").map((row) => row.id)).toEqual([
        id,
      ]);
      expect(main.failed).toBe(true);
      expect(main.rows.filter((row) => row.verdict === "error").map((row) => row.id)).toEqual([id]);
      if (stage === "network") delete results[id][0].unlockedMs;
      else if (stage === "fresh") delete results[id][0].firstPaintMs;
      else results[id].pop();
      expect(() => checkLoads(results, "develop")).toThrow();
    }
  });

  test("even develop rejects missing, partial, invalid or bypassed measurements", () => {
    expect(() => checkLoads({}, "develop")).toThrow();
    for (const invalid of [[], samples(1).slice(1), samples(0), samples(NaN), samples(Infinity)]) {
      expect(() => checkLoads({ ...measurements(), fresh: invalid }, "develop")).toThrow();
    }
    for (const phase of ["responseMs", "streamMs", "unlockedMs"] as const) {
      for (const duration of [undefined, NETWORK_ROUND_TRIP_MS - 1, 100]) {
        const results = measurements();

        results.network[0][phase] = duration;
        expect(() => checkLoads(results, "develop")).toThrow();
      }
    }
  });
});
