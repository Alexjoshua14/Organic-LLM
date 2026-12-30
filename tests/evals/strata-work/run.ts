/**
 * bun tests/evals/strata-work/run.ts [--live] [--case=<id>] [--reverse] [--extract]
 * No user records, tools, provider fallback, app ledger or live run by default.
 * Evaluate both arms against the same material, models, generation settings and checks.
 */
import { lead, trials } from "./cases";

import { WorkRequestSchema } from "@/lib/strata/work/assistance";
import { gatewayRunner } from "@/lib/strata/work/gateway";
import { runWorkAssistance } from "@/lib/strata/work/run-assistance";

const split = process.argv.includes("--extract") ? "extract" : "parallel";
const live = process.argv.includes("--live");
const filter = process.argv.find((arg) => arg.startsWith("--case="))?.split("=")[1];
const selected = trials.filter((t) => !filter || t.id === filter);
if (!selected.length) throw Error("Unknown evaluation case");
if (live && !process.env.AI_GATEWAY_API_KEY)
  throw Error("Set AI_GATEWAY_API_KEY for live synthetic trials.");
const soloFirst = !process.argv.includes("--reverse");
let spent = 0;
let calls = 0;
const run = gatewayRunner(() => ({
  providerOptions: { gateway: { tags: ["op:strata.work.synthetic-eval"] } },
  onStepEnd: async () => {},
}));

for (const [index, trial] of selected.entries()) {
  const order = (index % 2 === 0) === soloFirst ? ["single", split] : [split, "single"];
  for (const route of order) {
    const request = WorkRequestSchema.parse({
      ...trial.input,
      route,
      // Deliberately limited to words also available in the single model's prompt.
      scoutFocus: route === "single" ? undefined : trial.scoutFocus,
    });
    if (!live) {
      console.log(
        JSON.stringify({ id: trial.id, route, lead, passages: request.passages.length, live })
      );
      continue;
    }
    const usage = [];
    const started = performance.now();
    try {
      const result = await runWorkAssistance(
        request,
        async (call, report) => {
          if (++calls > 20 || spent >= 0.2) throw Error("Test limit reached");
          return run(call, (value) => {
            spent += value.costUsd ?? 0.2;
            report(value);
          });
        },
        AbortSignal.timeout(55000)
      );
      const elapsedMs = Math.round(performance.now() - started);
      usage.push(...result.calls);
      const checks = trial.checks(result.proposal);
      const complete = result.calls.every((c) => c.ok);
      const costUsd =
        complete && result.calls.every((c) => c.costUsd !== null)
          ? result.calls.reduce((n, c) => n + c.costUsd!, 0)
          : null;
      console.log(
        JSON.stringify({
          id: trial.id,
          route,
          lead,
          complete,
          elapsedMs,
          costUsd,
          usage,
          warnings: result.warnings,
          checks,
          proposal: result.proposal,
        })
      );
      if (!complete) process.exitCode = 1;
    } catch (err) {
      const code = (err as { statusCode?: number })?.statusCode;
      console.error(
        JSON.stringify({
          id: trial.id,
          route,
          lead,
          failed: true,
          kind: err instanceof Error ? err.name : "Unknown",
          code,
          elapsedMs: Math.round(performance.now() - started),
        })
      );
      process.exit(1);
    }
  }
}
