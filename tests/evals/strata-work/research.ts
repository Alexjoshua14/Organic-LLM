/**
 * Optional provider smoke test. One public query, one page read, one model call.
 * Keep recordings outside the checkout. The browser never receives provider keys.
 * bun --conditions=react-server tests/evals/strata-work/research.ts --live
 * Pass the printed file as STRATA_WORK_RESEARCH to Playwright.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { lead } from "./cases";

import { searchWeb } from "@/lib/exa/client";
import { fetchUrlCommitViaExa } from "@/lib/strata/fetch-url-exa";
import { sanitizeRawUserInput } from "@/lib/strata/input-safety";
import { WorkRequestSchema } from "@/lib/strata/work/assistance";
import { gatewayRunner } from "@/lib/strata/work/gateway";
import { runWorkAssistance } from "@/lib/strata/work/run-assistance";

if (!process.argv.includes("--live") || !process.env.EXA_API_KEY || !process.env.AI_GATEWAY_API_KEY)
  throw Error("Requires --live with configured Exa and gateway access.");

const query = "Vegetarian kombu dashi stock kelp steep time recipe";
const prompt =
  "Draft a simple version for two with at least two steps. Quote one short phrase from the passage as evidence. Flag any quantities you inferred.";
const start = performance.now();
const { sources, error } = await searchWeb(query, { numResults: 8, type: "auto" });
if (error || sources.length < 2) throw Error("Search did not return two results.");
const results = sources.map(({ title, url, snippet }) => ({ title, url, snippet: snippet ?? "" }));
const searchMs = Math.round(performance.now() - start);
const hit = results.findIndex(
  (item) => item.url.startsWith("https://") && /kombu/i.test(item.title ?? "")
);
if (hit < 0) throw Error("No matching public page.");
const article = await fetchUrlCommitViaExa(results[hit]!.url);
if (!article.ok) throw Error("No article text. No model call made.");
const extractionMs = Math.round(performance.now() - start) - searchMs;
const body = sanitizeRawUserInput(article.text);
const offset = body.search(/\b(steep|soak|simmer)/i);
if (offset < 0) throw Error("No method on the page. No model call made.");
const passage = body.slice(Math.max(0, offset - 240), offset + 1300).trim();
const request = WorkRequestSchema.parse({
  pageId: "00000000-0000-4000-8000-000000000008",
  route: "single",
  freshReader: false,
  modelId: lead,
  effort: "low",
  prompt,
  passages: [{ kind: "web", text: passage }],
});
const response = await runWorkAssistance(
  request,
  gatewayRunner(() => ({
    providerOptions: { gateway: { tags: ["op:strata.work.synthetic-research"] } },
    onStepEnd: async () => {},
  })),
  AbortSignal.timeout(55000)
);
const { recipe, evidence } = response.proposal;
if (
  !recipe ||
  recipe.steps.length < 2 ||
  !evidence.length ||
  !evidence.every((e) => passage.includes(e.quote))
)
  throw Error("Could not trace a usable recipe back to the chosen passage.");

const record = join(mkdtempSync(join(tmpdir(), "organic-research-")), "trial.json");
writeFileSync(record, JSON.stringify({ query, results, hit, body, request, response }), {
  mode: 0o600,
  flag: "wx",
});
console.log(
  JSON.stringify({
    record,
    searchMs,
    extractionMs,
    totalMs: Math.round(performance.now() - start),
    steps: recipe.steps.length,
    quotes: evidence.length,
    calls: response.calls,
  })
);
