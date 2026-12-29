/** The approved ceiling includes the network delay in the last scenario. Compare unrounded ms. */
export const ARCADIA_BUDGET_MS = 250;
export const NETWORK_ROUND_TRIP_MS = 50;
export const SAMPLE_COUNT = 9;

export const SCENARIOS = {
  data: "Prepare latest page",
  transcript: "Transcript",
  composer: "Composer",
  fresh: "Fresh shell and thread",
  switch: "Switch populated threads",
  paste: "Switch with a large paste",
  network: "Switch with delayed response",
} as const;

export type Scenario = keyof typeof SCENARIOS;
export type Sample = {
  ms: number;
  firstPaintMs?: number;
  responseMs?: number;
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
  const times = samples.map(({ ms, firstPaintMs }) => Math.max(ms, firstPaintMs ?? 0));
  const ms = median(times);
  const verdict = ms <= ARCADIA_BUDGET_MS ? "pass" : target === "develop" ? "warning" : "error";

  return { ms, readyMs, verdict, min: Math.min(...times), max: Math.max(...times) };
}

export function checkLoads(results: Partial<Record<Scenario, Sample[]>>, target: string) {
  const rows = (Object.keys(SCENARIOS) as Scenario[]).map((id) => {
    const samples = results[id];

    if (!samples) throw new Error(`Missing Arcadia measurements for ${id}`);
    // A fresh document can report an editable, positioned thread before presenting any text.
    // A switch has already painted the previous thread, so its FCP is irrelevant.
    const firstPaintMs =
      id === "composer" || id === "transcript" || id === "fresh"
        ? median(samples.map((sample) => sample.firstPaintMs ?? NaN))
        : undefined;
    const timing = assess(samples, target);

    if (id === "network") {
      for (const { ms, responseMs } of samples) {
        if (
          !(
            typeof responseMs === "number" &&
            responseMs >= NETWORK_ROUND_TRIP_MS &&
            responseMs < ms
          )
        ) {
          throw new Error("Network measurement must include the delayed response and rendering");
        }
      }
    }

    const responseMs =
      id === "network" ? median(samples.map((sample) => sample.responseMs ?? NaN)) : undefined;

    return { id, name: SCENARIOS[id], ...timing, firstPaintMs, responseMs, samples };
  });

  return { rows, failed: rows.some((row) => row.verdict === "error") };
}
