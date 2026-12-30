import type { LoadThread } from "../fixtures/arcadia-load-threads";

import { LOAD_THREADS, THREAD_IDS } from "../fixtures/arcadia-load-threads";

/** Include the network delay in the same ceiling. Compare unrounded ms. */
export const ARCADIA_BUDGET_MS = 250;
export const NETWORK_ROUND_TRIP_MS = 50;
export const SAMPLE_COUNT = 9;

/** Keep the original IDs for the 222-message reference in historical reports. */
export function dataId(thread: LoadThread) {
  return thread === "standard" ? "data" : (`data-${thread}` as const);
}

export const SCENARIOS = [
  ...THREAD_IDS.map(
    (thread) =>
      ({
        id: dataId(thread),
        thread,
        stage: "data",
        name: `Prepare · ${LOAD_THREADS[thread].label}`,
      }) as const
  ),
  { id: "transcript", stage: "transcript", thread: "standard", name: "Transcript" },
  { id: "composer", stage: "composer", thread: "standard", name: "Composer" },
  ...THREAD_IDS.map(
    (thread) =>
      ({
        id: thread === "standard" ? "fresh" : `fresh-${thread}`,
        thread,
        stage: "fresh",
        name: `Fresh · ${LOAD_THREADS[thread].label}`,
      }) as const
  ),
  { id: "switch", stage: "switch", thread: "standard", name: "Switch · 222 messages" },
  { id: "switch-empty", stage: "switch", thread: "empty", name: "Switch · empty thread" },
  {
    id: "switch-phone",
    stage: "switch",
    thread: "eleven",
    name: "Switch · 11 messages on phone",
    phone: true,
  },
  { id: "paste", stage: "switch", thread: "paste", name: "Switch · large paste and rich reply" },
  { id: "network", stage: "network", thread: "standard", name: "Delayed · 222 messages" },
  {
    id: "network-mixed",
    stage: "network",
    thread: "mixed",
    name: "Delayed · 50 mixed messages on phone",
    phone: true,
  },
  { id: "network-tools", stage: "network", thread: "tools", name: "Delayed · saved tool results" },
  { id: "network-large", stage: "network", thread: "large", name: "Delayed · 1,400 messages" },
] as const satisfies readonly {
  id: string;
  name: string;
  stage: "data" | "transcript" | "composer" | "fresh" | "switch" | "network";
  thread: LoadThread;
  phone?: boolean;
}[];

export type LoadCase = (typeof SCENARIOS)[number];
export type Scenario = LoadCase["id"];
export type Sample = {
  ms: number;
  firstPaintMs?: number;
  responseMs?: number;
  streamMs?: number;
  unlockedMs?: number;
};

export function median(values: number[]) {
  if (values.length !== SAMPLE_COUNT || values.some((n) => !Number.isFinite(n) || n <= 0)) {
    throw new Error(`Expected ${SAMPLE_COUNT} positive, finite measurements`);
  }

  return [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
}

/** A PR's base always wins over the source branch. Local runs can preview either policy. */
export function budgetTarget(env: Record<string, string | undefined>) {
  const target = env.GITHUB_BASE_REF || env.GITHUB_REF_NAME;

  if (env.GITHUB_ACTIONS && !target) throw new Error("Missing CI target branch");

  return target ?? "develop";
}

export function assess(samples: Sample[], target: string) {
  const readyMs = median(samples.map((sample) => sample.ms));
  const times = samples.map(({ ms, firstPaintMs, unlockedMs }) =>
    Math.max(ms, firstPaintMs ?? 0, unlockedMs ?? 0)
  );
  const ms = median(times);
  const verdict = ms <= ARCADIA_BUDGET_MS ? "pass" : target === "develop" ? "warning" : "error";

  return { ms, readyMs, verdict, min: Math.min(...times), max: Math.max(...times) };
}

export function checkLoads(results: Partial<Record<Scenario, Sample[]>>, target: string) {
  const rows = SCENARIOS.map(({ id, name, stage, thread }) => {
    const samples = results[id];

    if (!samples) throw new Error(`Missing Arcadia measurements for ${id}`);
    // A fresh document can report an editable, positioned thread before presenting any text.
    // A switch has already painted the previous thread, so its FCP is irrelevant.
    const firstPaintMs =
      stage === "composer" || stage === "transcript" || stage === "fresh"
        ? median(samples.map((sample) => sample.firstPaintMs ?? NaN))
        : undefined;
    const timing = assess(samples, target);

    let responseMs, streamMs, unlockedMs;

    if (stage === "network") {
      const pages = samples.map((sample) => sample.responseMs ?? NaN);
      const streams = samples.map((sample) => sample.streamMs ?? NaN);
      const unlocks = samples.map((sample) => sample.unlockedMs ?? NaN);

      responseMs = median(pages);
      streamMs = median(streams);
      unlockedMs = median(unlocks);
      samples.forEach(({ ms }, i) => {
        if (
          pages[i] < NETWORK_ROUND_TRIP_MS ||
          streams[i] < NETWORK_ROUND_TRIP_MS ||
          pages[i] >= ms ||
          pages[i] + streams[i] >= unlocks[i]
        ) {
          throw new Error("Network measurement must include the page, stream check and rendering");
        }
      });
    }

    return {
      id,
      name,
      stage,
      thread,
      ...timing,
      firstPaintMs,
      responseMs,
      streamMs,
      unlockedMs,
      samples,
    };
  });

  return { rows, failed: rows.some((row) => row.verdict === "error") };
}
