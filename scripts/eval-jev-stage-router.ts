/**
 * Scores Jev Stage routing on synthetic labeled messages. MAKES PAID GATEWAY CALLS unless --dry.
 * bun scripts/eval-jev-stage-router.ts [flags]
 *
 * --mode=baseline  Today's router: one Jev call on the whole message (default).
 * --mode=split     Split the message, then route every request in one Jev call. Throws until
 *                  `routeJevStageRequests` in lib/jev-stage/router.ts is written.
 * --model=<id>     Gateway model for the splitter. Split mode only.
 * --set=tune       tune (default), holdout or all. Read holdout only to confirm a choice.
 * --case=<id>      One case from either set; overrides --set.
 * --repeat=N       Runs per case (default 1).
 * --dry            Validate and list the cases. No model calls and no key needed.
 *
 * Needs AI_GATEWAY_API_KEY; Bun loads .env.local from the directory you run this in.
 * Cases run one at a time so latency is comparable. Every case starts from an empty Stage, and
 * only routing is scored: Respond and Orchestrate never run. Full results go to
 * .context/jev-stage-eval/<timestamp>-<mode>.json (gitignored).
 */
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import { gateway } from "@ai-sdk/gateway";

import {
  JEV_STAGE_CONFIDENCE_FLOOR,
  JEV_STAGE_MAX_REQUESTS,
  JEV_STAGE_ROUTER_TIMEOUT_MS,
  JEV_STAGE_SPLIT_MODEL,
  JEV_STAGE_SPLIT_TIMEOUT_MS,
} from "@/lib/jev-stage/constants";
import { routeJevStage, routeJevStageRequests } from "@/lib/jev-stage/router";
import { JevStageActionKindSchema, type JevStageCandidate } from "@/lib/jev-stage/schema";
import {
  resolveRequestSpans,
  splitJevStageMessage,
  type JevStageSplit,
  type SplitGenerate,
} from "@/lib/jev-stage/split";
import { createSplitGenerate } from "@/lib/jev-stage/split-model";
import { invalidSelectedActionReason, isExplicitStageClear } from "@/lib/jev-stage/validate-action";
import { createJevGenerate, type JevGenerate } from "@/lib/llm/jev";
import { computeUsageCostUsd, listedModelCost } from "@/lib/rate-limit/llm-cost";
import { stageKnowledgeContext } from "@/lib/stage/knowledge";
import { emptyStageState } from "@/lib/stage/schema";
import { readGatewayBilledCostUsd } from "@/lib/usage/gateway-attribution";
import {
  JEV_STAGE_REQUEST_CASES,
  type JevStageRequestCase,
} from "@/tests/fixtures/jev-stage-requests";
import {
  scoreJevStageRequests,
  summarizeJevStageScores,
  summarizeLatency,
  type JevStageDecision,
  type JevStageRequestScore,
} from "@/tests/helpers/jev-stage-request-score";

const MAX_MESSAGE_CHARS = 8_000;
const OUTPUT_DIR = resolve(import.meta.dir, "../.context/jev-stage-eval");

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function readOptions() {
  const flags = new Map<string, string>();
  let dry = false;

  for (const arg of process.argv.slice(2)) {
    const match = /^--(mode|model|set|case|repeat)=(.+)$/.exec(arg);

    if (match) flags.set(match[1]!, match[2]!);
    else if (arg === "--dry") dry = true;
    else fail(`Unknown argument "${arg}". See the usage at the top of this script.`);
  }

  const mode = flags.get("mode") ?? "baseline";
  const set = flags.get("set") ?? "tune";
  const repeat = Number(flags.get("repeat") ?? 1);

  if (mode !== "baseline" && mode !== "split") fail("--mode must be baseline or split.");
  if (set !== "tune" && set !== "holdout" && set !== "all") {
    fail("--set must be tune, holdout or all.");
  }
  if (!Number.isInteger(repeat) || repeat < 1) fail("--repeat must be a whole number from 1.");
  if (flags.has("model") && mode !== "split") fail("--model only applies to --mode=split.");

  return {
    dry,
    mode,
    set,
    repeat,
    caseId: flags.get("case"),
    model: flags.get("model") ?? JEV_STAGE_SPLIT_MODEL,
  };
}

const options = readOptions();
const cases = JEV_STAGE_REQUEST_CASES.filter((entry) =>
  options.caseId ? entry.id === options.caseId : options.set === "all" || entry.set === options.set
);

if (!cases.length) fail(`No case matches --case=${options.caseId}. Use --dry --set=all to list them.`);

/** Checks the labels against the app's own limits, action kinds and clear guard. */
function caseProblems(entry: JevStageRequestCase): string[] {
  const problems: string[] = [];
  let cursor = 0;

  if (entry.message.length > MAX_MESSAGE_CHARS) problems.push("message is too long");
  if (entry.requests.length > JEV_STAGE_MAX_REQUESTS) problems.push("more requests than allowed");
  if (
    entry.correctionTarget &&
    !entry.activeWorkers?.some((worker) => worker.turnId === entry.correctionTarget)
  ) {
    problems.push("correctionTarget is not an active worker");
  }
  for (const { text, action } of entry.requests) {
    const at = entry.message.indexOf(text, cursor);

    if (!text || at < 0) problems.push(`"${clip(text)}" is not in the message in order`);
    else cursor = at + text.length;
    if (!JevStageActionKindSchema.safeParse(action).success) problems.push(`unknown ${action}`);
    if (action === "clear_pieces" && !isExplicitStageClear(text)) {
      problems.push(`the clear guard would refuse "${clip(text)}"`);
    }
  }

  return problems;
}

type CallCost = {
  call: "split" | "route";
  model: string;
  source: "billed" | "estimated" | "missing";
  usd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
};

/**
 * The app's helpers turn missing usage into zero and price unlisted models at a default rate.
 * Both are fine for budgets but would pass for measurements here, so read each call directly.
 */
function readCallCost(
  base: Pick<CallCost, "call" | "model">,
  usage: { inputTokens?: number; outputTokens?: number } | undefined,
  billedUsd: number | undefined
): CallCost {
  // A real call always has input tokens, so zero means none were reported.
  const inputTokens = usage?.inputTokens || null;
  const outputTokens = inputTokens === null ? null : (usage?.outputTokens ?? null);

  if (billedUsd !== undefined) {
    return { ...base, source: "billed", usd: billedUsd, inputTokens, outputTokens };
  }
  if (inputTokens === null || !listedModelCost(base.model)) {
    return { ...base, source: "missing", usd: null, inputTokens, outputTokens };
  }

  return {
    ...base,
    source: "estimated",
    usd: computeUsageCostUsd(base.model, { inputTokens, outputTokens: outputTokens ?? 0 }),
    inputTokens,
    outputTokens,
  };
}

/** Wraps both live calls. A call that fails or times out stays "missing": it may be billed. */
function createMeter() {
  const calls: CallCost[] = [];
  const start = (base: Pick<CallCost, "call" | "model">) =>
    calls.push(readCallCost(base, undefined, undefined)) - 1;
  const liveJev = createJevGenerate((id) => gateway.decisionModel(id));
  const liveSplit = createSplitGenerate({ model: options.model });

  const jev: JevGenerate = async (args) => {
    const base = { call: "route" as const, model: args.model };
    const index = start(base);
    const result = await liveJev(args);

    calls[index] = readCallCost(
      base,
      result.usage,
      readGatewayBilledCostUsd(result.providerMetadata)
    );

    return result;
  };
  const split: SplitGenerate = async (args) => {
    const base = { call: "split" as const, model: options.model };
    const index = start(base);
    const result = await liveSplit(args);
    // The splitter returns one number, so a cost equal to the estimate is called an estimate.
    const estimate = result.usage && computeUsageCostUsd(options.model, result.usage);

    calls[index] = readCallCost(
      base,
      result.usage,
      result.costUsd === estimate ? undefined : result.costUsd
    );

    return result;
  };

  return { calls, jev, split };
}

type EvalRun = {
  caseId: string;
  set: JevStageRequestCase["set"];
  tags: string[];
  repeat: number;
  decisions: JevStageDecision[];
  score: JevStageRequestScore;
  fellBack: boolean;
  fallbackReasons: string[];
  split: Pick<JevStageSplit, "source" | "reason"> | null;
  latencyMs: number;
  splitMs: number | null;
  routeMs: number;
  calls: CallCost[];
  costUsd: number | null;
  /** A clear that would run although no label asked for one. */
  unwantedClear: boolean;
  /** A clear the guard would refuse, so routing chose it but nothing would happen. */
  refusedClear: boolean;
};

/** What the turn would run: an action with unusable args becomes Respond, as in `turn.ts`. */
function toDecision(
  text: string,
  selected: JevStageCandidate,
  correctionTarget: string | undefined
): { decision: JevStageDecision; blocked: string | null } {
  const blocked = invalidSelectedActionReason(selected);
  const action = blocked ? "respond" : selected.kind;
  const decision: JevStageDecision = { text, action };

  if (action === "captures") {
    decision.captureText = (selected.args.captures as { text: string }[])
      .map((capture) => capture.text)
      .join("\n");
  }
  if (correctionTarget) decision.correctionTarget = correctionTarget;

  return { decision, blocked };
}

async function runCase(entry: JevStageRequestCase, repeat: number): Promise<EvalRun> {
  const stage = emptyStageState();
  const meter = createMeter();
  const context = {
    message: entry.message,
    summary: stage.summary,
    knowledgeHint: JSON.stringify(stageKnowledgeContext(stage)),
    stage,
    generate: meter.jev,
    activeWorkers: entry.activeWorkers,
  };
  const started = performance.now();
  let split: JevStageSplit | null = null;
  let routed: {
    text: string;
    selected: JevStageCandidate;
    fellBack: boolean;
    fallbackReason: string | null;
    correctionTarget?: string;
  }[];
  let routeMs: number;

  if (options.mode === "split") {
    split = await splitJevStageMessage({ message: entry.message, generate: meter.split });
    const result = await routeJevStageRequests({ ...context, requests: split.requests });

    routed = result.routed.map((item) => ({ ...item, text: item.request.text }));
    routeMs = result.routerMs;
  } else {
    const result = await routeJevStage(context);

    routed = [{ ...result, text: entry.message }];
    routeMs = result.routerMs;
  }

  const latencyMs = Math.round(performance.now() - started);
  // Copied now: a split that timed out can still finish later and change the meter.
  const calls = [...meter.calls];
  const results = routed.map((item) => ({
    ...item,
    ...toDecision(item.text, item.selected, item.correctionTarget),
  }));
  const decisions = results.map((item) => item.decision);
  const clears = decisions.filter(
    (decision) => decision.action === "clear_pieces" && !decision.correctionTarget
  );
  const fallbackReasons = [
    ...(split?.source === "fallback" ? [`split: ${split.reason}`] : []),
    ...results.flatMap((item) => {
      const reason = item.blocked ?? (item.fellBack ? (item.fallbackReason ?? "unknown") : null);

      return reason ? [`route: ${reason}`] : [];
    }),
  ];

  return {
    caseId: entry.id,
    set: entry.set,
    tags: entry.tags,
    repeat,
    decisions,
    score: scoreJevStageRequests(entry, decisions),
    fellBack: fallbackReasons.length > 0,
    fallbackReasons,
    split: split && { source: split.source, reason: split.reason },
    latencyMs,
    splitMs: split?.ms ?? null,
    routeMs,
    calls,
    costUsd: calls.some((call) => call.usd === null)
      ? null
      : calls.reduce((total, call) => total + call.usd!, 0),
    unwantedClear:
      !entry.requests.some((request) => request.action === "clear_pieces") &&
      clears.some((decision) => isExplicitStageClear(decision.text)),
    refusedClear: clears.some((decision) => !isExplicitStageClear(decision.text)),
  };
}

function clip(text: string, max = 90): string {
  const line = text.replace(/\s+/g, " ").trim();

  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

const percent = (value: number | null) =>
  value === null ? "n/a" : `${(value * 100).toFixed(1)}%`;
const ms = (value: number | null) => (value === null ? "n/a" : `${Math.round(value)} ms`);
const usd = (value: number | null) => (value === null ? "not reported" : `$${value.toFixed(6)}`);

function latencyLine(label: string, values: number[]): string {
  const { p50, p95, samples } = summarizeLatency(values);

  return `${label.padEnd(18)}p50 ${ms(p50)}, p95 ${ms(p95)} (${samples} samples)`;
}

function listRequests(
  label: string,
  items: { text: string; action: string; captureText?: string; correctionTarget?: string }[]
) {
  items.forEach((item, index) => {
    const file = item.captureText === undefined ? "" : ` | files "${clip(item.captureText, 50)}"`;
    const target = item.correctionTarget ? ` | corrects ${item.correctionTarget.slice(0, 8)}` : "";

    console.log(
      `  ${(index ? "" : label).padEnd(9)}${item.action.padEnd(15)}"${clip(item.text)}"${file}${target}`
    );
  });
}

function missReasons(run: EvalRun): string[] {
  const { score } = run;

  return [
    ...(score.covered < score.labeled ? [`routing ${score.covered}/${score.labeled}`] : []),
    // Baseline never splits, so a split miss there would only repeat the routing miss.
    ...(run.split && !score.exactSplit ? ["split"] : []),
    ...(score.captures.exact < score.captures.expected ? ["capture text"] : []),
    ...(score.correctionCorrect === false ? ["correction"] : []),
    ...(run.unwantedClear ? ["UNWANTED CLEAR"] : []),
    ...(run.refusedClear ? ["clear refused by the guard"] : []),
  ];
}

function printMisses(runs: EvalRun[]) {
  const misses = runs.flatMap((run) => {
    const reasons = missReasons(run);

    return reasons.length ? [{ run, reasons }] : [];
  });

  console.log(`\nMisses: ${misses.length} of ${runs.length} runs`);
  for (const { run, reasons } of misses) {
    const entry = cases.find((item) => item.id === run.caseId)!;

    console.log(`\n${run.caseId} (${run.set}, run ${run.repeat}): ${reasons.join(", ")}`);
    listRequests("expected", entry.requests);
    if (entry.correctionTarget) {
      console.log(`${"".padEnd(11)}corrects ${entry.correctionTarget.slice(0, 8)}`);
    }
    listRequests("actual", run.decisions);
    for (const reason of run.fallbackReasons) console.log(`${"".padEnd(11)}fallback: ${reason}`);
  }
}

function printSummary(runs: EvalRun[], summary: ReturnType<typeof summarizeJevStageScores>) {
  const calls = runs.flatMap((run) => run.calls);
  const count = (source: CallCost["source"]) =>
    calls.filter((call) => call.source === source).length;
  const noUsage = calls.filter((call) => call.inputTokens === null).length;
  const row = (label: string, value: string) => console.log(`${label.padEnd(18)}${value}`);

  console.log(`\nSummary: ${options.mode}, ${summary.runs} scored runs`);
  row("Routing accuracy", `${percent(summary.routingAccuracy)} (${summary.covered}/${summary.labeled} requests)`);
  row("Unobserved", `${summary.unobserved} uncovered requests that Respond or Orchestrate may still finish`);
  row(
    "Exact split",
    `${percent(summary.exactSplitRate)} of runs${options.mode === "baseline" ? " (baseline never splits)" : ""}`
  );
  row("Under-split", `${summary.underSplit} runs, ${summary.missedSplits} missed splits`);
  row("Over-split", `${summary.overSplit} runs, ${summary.extraSplits} extra splits`);
  row(
    "Capture text",
    `${percent(summary.captures.accuracy)} (${summary.captures.exact}/${summary.captures.expected})`
  );
  row(
    "Corrections",
    `${percent(summary.corrections.accuracy)} (${summary.corrections.correct}/${summary.corrections.scored})`
  );
  row("Fallback rate", percent(summary.fallbackRate));
  row(
    "Clears",
    `${runs.filter((run) => run.unwantedClear).length} runs with an unwanted clear, ${runs.filter((run) => run.refusedClear).length} with a clear the guard refuses`
  );
  if (options.mode === "split") {
    const split = (source: JevStageSplit["source"]) =>
      runs.filter((run) => run.split?.source === source).length;

    row(
      "Splitter",
      `${options.model}: ${split("split")} trusted, ${split("fallback")} fell back, ${split("skipped")} skipped`
    );
    console.log(
      latencyLine(
        "Split latency",
        runs.flatMap((run) =>
          run.splitMs === null || run.split?.source === "skipped" ? [] : [run.splitMs]
        )
      )
    );
  }
  console.log(latencyLine("Route latency", runs.map((run) => run.routeMs)));
  console.log(latencyLine("Total latency", runs.map((run) => run.latencyMs)));
  if (runs.length < 20) console.log(`${"".padEnd(18)}Under 20 samples, p95 is just the slowest run.`);
  row("Cost", `total ${usd(summary.cost.totalUsd)}, mean ${usd(summary.cost.meanUsd)} per run`);
  row(
    "Cost source",
    `${count("billed")} calls billed by the Gateway, ${count("estimated")} estimated from list prices, ${count("missing")} missing`
  );
  if (summary.cost.missing) {
    row("", `INCOMPLETE: ${summary.cost.missing} runs have an unknown cost and are left out.`);
  }
  if (noUsage) row("", `Token usage is missing for ${noUsage} of ${calls.length} calls.`);

  console.log("\nRouting accuracy by tag");
  for (const tag of [...new Set(runs.flatMap((run) => run.tags))].sort()) {
    const part = summarizeJevStageScores(runs.filter((run) => run.tags.includes(tag)));

    row(`  ${tag}`, ` ${percent(part.routingAccuracy)} (${part.covered}/${part.labeled})`);
  }
}

const problems = cases.flatMap((entry) =>
  caseProblems(entry).map((problem) => `${entry.id}: ${problem}`)
);

if (problems.length) fail(`Fix the fixture first:\n${problems.join("\n")}`);

if (options.dry) {
  for (const entry of cases) {
    console.log(`\n${entry.id} (${entry.set}) [${entry.tags.join(", ")}]`);
    listRequests("", entry.requests);
  }
  console.log(`\n${cases.length} valid cases. No model calls were made.`);
  process.exit(0);
}

if (!process.env.AI_GATEWAY_API_KEY?.trim()) {
  fail("AI_GATEWAY_API_KEY is not set. Add it to .env.local, or use --dry to check the cases.");
}

if (options.mode === "split") {
  // A free call with a canned answer, so an unwritten router stops here and not after paid splits.
  try {
    await routeJevStageRequests({
      requests: [{ id: crypto.randomUUID(), text: "hello", start: 0, end: 5 }],
      message: "hello",
      summary: "",
      knowledgeHint: "",
      generate: async () => ({ answers: {} }),
    });
  } catch (error) {
    fail(`Split mode can't run: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!resolveRequestSpans("hello", ["hello"])) {
    console.warn(
      "Warning: resolveRequestSpans rejects even a perfect quote, so every split will fall back."
    );
  }
}

const planned = cases.length * options.repeat;
const runs: EvalRun[] = [];
const errors: { caseId: string; repeat: number; message: string }[] = [];

console.log(
  `Running ${planned} paid ${options.mode} runs (${cases.length} cases, ${options.repeat} each)`
);
for (let repeat = 1; repeat <= options.repeat; repeat += 1) {
  for (const entry of cases) {
    try {
      const run = await runCase(entry, repeat);

      runs.push(run);
      console.log(
        `${missReasons(run).length ? "miss" : "ok  "} ${entry.id} ${run.score.covered}/${run.score.labeled} ${run.latencyMs} ms`
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      errors.push({ caseId: entry.id, repeat, message });
      console.error(`fail ${entry.id}: ${message}`);
    }
  }
}

const summary = summarizeJevStageScores(runs);
const at = new Date().toISOString();
const file = join(OUTPUT_DIR, `${at.replace(/[:.]/g, "-")}-${options.mode}.json`);

printMisses(runs);
printSummary(runs, summary);
if (errors.length) {
  console.error(`\n${errors.length} of ${planned} runs failed and are not in any rate above.`);
}

await mkdir(OUTPUT_DIR, { recursive: true });
await writeFile(
  file,
  `${JSON.stringify(
    {
      at,
      mode: options.mode,
      set: options.caseId ? null : options.set,
      caseId: options.caseId ?? null,
      repeat: options.repeat,
      splitModel: options.mode === "split" ? options.model : null,
      settings: {
        confidenceFloor: JEV_STAGE_CONFIDENCE_FLOOR,
        routerTimeoutMs: JEV_STAGE_ROUTER_TIMEOUT_MS,
        splitTimeoutMs: JEV_STAGE_SPLIT_TIMEOUT_MS,
        maxRequests: JEV_STAGE_MAX_REQUESTS,
      },
      summary,
      splitLatencyMs: summarizeLatency(
        runs.flatMap((run) =>
          run.splitMs === null || run.split?.source === "skipped" ? [] : [run.splitMs]
        )
      ),
      routeLatencyMs: summarizeLatency(runs.map((run) => run.routeMs)),
      errors,
      cases,
      runs,
    },
    null,
    2
  )}\n`
);
console.log(`\nFull results: ${file}`);
if (errors.length) process.exitCode = 1;
