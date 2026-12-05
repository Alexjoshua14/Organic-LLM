/**
 * Picks a thread's core model for a line of thought: weight each model's domain scores by what
 * the intent needs, then charge for cost according to how deep the work is. Deterministic and
 * free; the intake's model call only supplies the domain weights and depth.
 *
 * Client-safe.
 */

import type { IntentDepth, IntentDomain, IntentDomainWeights } from "./types";

import { MODEL_PROFILES, type ModelProfile } from "./model-profiles";
import { INTENT_DOMAINS } from "./types";

import { chatModelById } from "@/lib/schemas/chat";

/** Score lost per cost tier. Light work is cost-sensitive; deep work pays for intelligence. */
export const COST_PENALTY_PER_TIER: Record<IntentDepth, number> = {
  light: 0.1,
  standard: 0.04,
  deep: 0.015,
};

/** Small bonus for claims backed by independent evaluations over vendor tables or nothing. */
const EVIDENCE_BONUS: Record<ModelProfile["evidence"], number> = {
  independent: 0.01,
  vendor: 0,
  unverified: -0.03,
};

const DOMAIN_PATTERNS: Record<IntentDomain, RegExp> = {
  ideation:
    /\b(ideat\w*|brainstorm\w*|ideas?|concepts?|explor\w*|invent\w*|imagin\w*|vision\w*|innovat\w*|product|startup)\b/i,
  strategy:
    /\b(strateg\w*|roadmap\w*|market\w*|business|pricing|positioning|go-to-market|growth|pitch\w*|product|launch\w*|investor\w*)\b/i,
  architecture:
    /\b(architect\w*|system design|infra\w*|scal\w*|distributed|schemas?|api design|platform)\b/i,
  coding:
    /\b(cod(e|ing)|debug\w*|refactor\w*|implement\w*|typescript|python|rust|bugs?|tests?|deploy\w*|compil\w*|webhooks?|frontend|backend)\b/i,
  research:
    /\b(research\w*|investigat\w*|compar\w*|literature|sources|survey\w*|learn\w*|study\w*|landscape)\b/i,
  math_science:
    /\b(math\w*|proofs?|physics|equations?|statistic\w*|chemistry|biology|quantum|calculus|battery|materials?)\b/i,
  writing:
    /\b(writ\w*|draft\w*|essays?|blog\w*|story|stories|copy\w*|edit\w*|emails?|poems?|narrative\w*|newsletter\w*)\b/i,
  quick: /\b(chat\w*|quick|casual\w*|small talk|hanging out)\b/i,
};

const DEEP_CUES =
  /\b(advanced|complex|deep|hard|frontier|rigorous|novel|cutting[- ]edge|research[- ]grade|ambitious)\b/i;
const LIGHT_CUES = /\b(quick|simple|casual|light|small|basic)\b/i;

/** Keyword fallback for the intake's domain weights. Normalized to sum to 1. */
export function classifyIntentDomains(text: string): IntentDomainWeights {
  const hits = INTENT_DOMAINS.filter((domain) => DOMAIN_PATTERNS[domain].test(text));
  const domains: IntentDomain[] =
    hits.length > 0 ? hits : ["ideation", "strategy", "research", "writing"];
  const weight = 1 / domains.length;

  return Object.fromEntries(domains.map((domain) => [domain, weight]));
}

export function classifyIntentDepth(text: string): IntentDepth {
  if (DEEP_CUES.test(text)) return "deep";
  if (LIGHT_CUES.test(text)) return "light";

  return "standard";
}

export function normalizeDomainWeights(weights: IntentDomainWeights): IntentDomainWeights {
  const entries = INTENT_DOMAINS.map(
    (domain) => [domain, Math.max(0, weights[domain] ?? 0)] as const
  ).filter(([, value]) => value > 0);
  const total = entries.reduce((sum, [, value]) => sum + value, 0);

  if (total === 0) return classifyIntentDomains("");

  return Object.fromEntries(entries.map(([domain, value]) => [domain, value / total]));
}

export type CoreModelScore = {
  profile: ModelProfile;
  fit: number;
  score: number;
};

export type CoreModelPick = {
  profile: ModelProfile;
  modelName: string;
  score: number;
  runnerUp?: { profile: ModelProfile; modelName: string; score: number };
  /** Top domains by weight, for the why line. */
  topDomains: IntentDomain[];
};

export function scoreCoreModels(params: {
  domains: IntentDomainWeights;
  depth: IntentDepth;
  /** Auto is ZDR-only; candidates without ZDR support are never pinned. */
  profiles?: ModelProfile[];
}): CoreModelScore[] {
  const weights = normalizeDomainWeights(params.domains);
  const penalty = COST_PENALTY_PER_TIER[params.depth];

  return (params.profiles ?? MODEL_PROFILES)
    .filter((profile) => {
      const row = chatModelById(profile.modelId);

      return profile.coreCandidate && row && row.supportsZeroDataRetention !== false;
    })
    .map((profile) => {
      const fit = INTENT_DOMAINS.reduce(
        (sum, domain) => sum + (weights[domain] ?? 0) * profile.domains[domain],
        0
      );

      return {
        profile,
        fit,
        score: fit - penalty * (profile.costTier - 1) + EVIDENCE_BONUS[profile.evidence],
      };
    })
    .sort((a, b) => b.score - a.score || a.profile.costTier - b.profile.costTier);
}

export function pickCoreModel(params: {
  domains: IntentDomainWeights;
  depth: IntentDepth;
  profiles?: ModelProfile[];
}): CoreModelPick | null {
  const scored = scoreCoreModels(params);
  const [best, second] = scored;

  if (!best) return null;
  const weights = normalizeDomainWeights(params.domains);
  const ranked = INTENT_DOMAINS.filter((domain) => (weights[domain] ?? 0) > 0).sort(
    (a, b) => (weights[b] ?? 0) - (weights[a] ?? 0)
  );
  // "Quick back-and-forth" is a reason only when it leads; otherwise it reads as noise.
  const topDomains = ranked.filter((domain, i) => domain !== "quick" || i === 0).slice(0, 3);
  const name = (profile: ModelProfile) => chatModelById(profile.modelId)?.name ?? profile.modelId;

  return {
    profile: best.profile,
    modelName: name(best.profile),
    score: best.score,
    runnerUp: second
      ? { profile: second.profile, modelName: name(second.profile), score: second.score }
      : undefined,
    topDomains,
  };
}

const DOMAIN_WORDS: Record<IntentDomain, string> = {
  ideation: "ideation",
  strategy: "product strategy",
  architecture: "system design",
  coding: "coding",
  research: "research",
  math_science: "math and science",
  writing: "writing",
  quick: "quick back-and-forth",
};

/** The "why Organic chose you" line, built from the evidence rather than written by a model. */
export function explainCoreModelPick(pick: CoreModelPick, depth: IntentDepth): string {
  const needs = pick.topDomains.map((domain) => DOMAIN_WORDS[domain]).join(", ");
  const lead = `${pick.modelName} is the best fit Organic knows of for ${needs}`;
  const versus = pick.runnerUp
    ? pick.runnerUp.profile.costTier > pick.profile.costTier
      ? `, at a lower price than ${pick.runnerUp.modelName}, the next-best fit`
      : `, ahead of ${pick.runnerUp.modelName}`
    : "";
  const depthNote =
    depth === "deep"
      ? " The work reads as deep, so intelligence outweighed cost."
      : depth === "light"
        ? " The work reads as light, so cost weighed heavily."
        : "";

  return `${lead}${versus}. ${pick.profile.summary}${depthNote}`;
}
