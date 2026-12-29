/**
 * What Organic knows about each model it can pin as a thread's core model or hand work to.
 *
 * v1 lives in code. Every claim carries its evidence level and an as-of date:
 * - `independent`: third-party indexes or reviews (e.g. Artificial Analysis), cited in `sources`.
 * - `vendor`: the provider's own tables, as reported by reviews. Treat as upper bounds.
 * - `unverified`: no sourced claims yet; only the model's place in Organic's catalog.
 *
 * Domain scores (0-1) are Organic's editorial reading of that evidence, not benchmark numbers.
 * The proposed model-intel worker replaces this file with distilled, dated rows in Supabase
 * (organic-llm-hub/decisions/20261201-auto-intent-model-intel-proposed.md).
 *
 * Client-safe: the panel reads strengths and weaknesses from here.
 */

import type { IntentDomain } from "./types";

import { models } from "@/lib/schemas/chat-models";

export type ModelEvidence = "independent" | "vendor" | "unverified";
export type DelegateLane = "fast" | "balanced" | "code" | "deep";

export type ModelSource = { title: string; url: string };

export type ModelProfile = {
  modelId: string;
  /** Short, token-cheap line for prompts and the panel. */
  summary: string;
  strengths: string[];
  weaknesses: string[];
  domains: Record<IntentDomain, number>;
  /** 1 (cheapest) to 4 (most expensive), from list price per million tokens. */
  costTier: 1 | 2 | 3 | 4;
  /** Lanes this model serves when another core model delegates to it. */
  delegateLanes: DelegateLane[];
  /** Whether Auto intent may pin it as a thread's core model. */
  coreCandidate: boolean;
  evidence: ModelEvidence;
  asOf: string;
  sources: ModelSource[];
};

const AS_OF = "2026-12-01";

const AA = (slug: string): ModelSource => ({
  title: "Artificial Analysis comparison",
  url: `https://artificialanalysis.ai/models/comparisons/${slug}`,
});

// The catalog may roll forward while this assessment still belongs to an earlier release.
// Keep the lane and editorial weights, but never transfer benchmark claims to a successor.
const flagship = models.openai.flagship;
const flagshipAssessed = flagship.id === "openai/gpt-6.2-astra";

export const MODEL_PROFILES: ModelProfile[] = [
  {
    modelId: "google/gemini-4-neon",
    summary:
      "Mid-tier Gemini 4 derived from Carbon; near the top of independent indexes (Artificial Analysis 61) at $3/M input, 1M context.",
    strengths: [
      "Frontier-level reasoning at a mid-tier price",
      "Formal and mathematical reasoning (vendor: RiemannBench 84.0)",
      "Very long context (1M tokens) and video understanding (vendor: LVBench 89.0)",
      "Open-ended ideation and synthesis across domains",
    ],
    weaknesses: [
      "Trails Claude Opus 5.5 on agentic terminal coding (Terminal-bench, FrontierCode 2.0)",
      "Most of its benchmark table is vendor-reported; safety report not yet published",
    ],
    domains: {
      ideation: 0.93,
      strategy: 0.9,
      architecture: 0.84,
      coding: 0.74,
      research: 0.88,
      math_science: 0.9,
      writing: 0.8,
      quick: 0.35,
    },
    costTier: 2,
    delegateLanes: [],
    coreCandidate: true,
    evidence: "independent",
    asOf: AS_OF,
    sources: [
      {
        title: "Google releases Gemini 4 Neon, ranking third on Artificial Analysis index",
        url: "https://letsdatascience.com/news/google-releases-gemini-4-neon-ranking-third-on-artificial-an-a84bb368",
      },
      { title: "DataCamp: Gemini 4 Neon", url: "https://www.datacamp.com/es/blog/gemini-4-neon" },
    ],
  },
  {
    modelId: "google/gemini-4-carbon",
    summary:
      "Google's strongest Gemini 4, aimed at complex multi-step coding, debugging and scientific research (Artificial Analysis 59 per Google).",
    strengths: [
      "Complex multi-step coding and debugging",
      "Scientific research and long reasoning chains",
    ],
    weaknesses: [
      "Spends more reasoning tokens than Argon; slower and costlier per answer",
      "Launch pricing ended 2026-11-30; list price rises to $4/$20 per M",
    ],
    domains: {
      ideation: 0.82,
      strategy: 0.8,
      architecture: 0.86,
      coding: 0.86,
      research: 0.86,
      math_science: 0.88,
      writing: 0.72,
      quick: 0.25,
    },
    costTier: 3,
    delegateLanes: [],
    coreCandidate: true,
    evidence: "vendor",
    asOf: AS_OF,
    sources: [
      {
        title: "SmartScope: Gemini 4 Hydrogen vs Argon vs Carbon",
        url: "https://smartscope.blog/en/blog/gemini-4-hydrogen-vs-argon-vs-carbon-differences-2026/",
      },
    ],
  },
  {
    modelId: "google/gemini-4-argon",
    summary:
      "Google's general Gemini 4 for most software and knowledge work (Artificial Analysis 50, high).",
    strengths: [
      "Everyday software development and knowledge work",
      "Strong vision (Roboflow 87.5%)",
    ],
    weaknesses: ["Below Carbon and Neon on independent intelligence indexes"],
    domains: {
      ideation: 0.72,
      strategy: 0.72,
      architecture: 0.74,
      coding: 0.76,
      research: 0.74,
      math_science: 0.7,
      writing: 0.72,
      quick: 0.45,
    },
    costTier: 2,
    delegateLanes: [],
    coreCandidate: true,
    evidence: "independent",
    asOf: AS_OF,
    sources: [AA("gemini-4-argon-vs-gemini-4-hydrogen")],
  },
  {
    modelId: "google/gemini-4-hydrogen",
    summary:
      "Fast, cost-efficient Gemini 4 for everyday coding and agent tasks (Artificial Analysis 54, xhigh; $1.50/$7.50 per M).",
    strengths: ["Fast everyday coding and agent steps", "Good value per token"],
    weaknesses: ["Not the pick for the hardest reasoning or long synthesis"],
    domains: {
      ideation: 0.7,
      strategy: 0.68,
      architecture: 0.7,
      coding: 0.78,
      research: 0.7,
      math_science: 0.7,
      writing: 0.68,
      quick: 0.7,
    },
    costTier: 2,
    delegateLanes: ["balanced"],
    coreCandidate: true,
    evidence: "independent",
    asOf: AS_OF,
    sources: [AA("gemini-4-argon-vs-gemini-4-hydrogen")],
  },
  {
    modelId: flagship.id,
    ...(flagshipAssessed
      ? {
          summary:
            "OpenAI's top tier for hard professional work (Artificial Analysis 62, max; $8/$40 per M).",
          strengths: [
            "Top independent intelligence index score",
            "Agentic and science tasks (Terminal-Bench-Science 77.1%)",
          ],
          weaknesses: [
            "Most expensive core candidate; roughly 2.7x Gemini 4 Neon per input token",
            "Coding trails Claude Fable 5.2 on FrontierCode 2.0 (44.2% vs 50.2%)",
          ],
          evidence: "independent" as const,
          sources: [AA("gpt-6-2-astra-vs-gpt-6-2-sol")],
        }
      : {
          summary:
            "OpenAI flagship for deep work. Routing weights are provisional until this version is evaluated.",
          strengths: ["Available for deep delegation"],
          weaknesses: ["Independent evaluation for this version is pending"],
          evidence: "unverified" as const,
          sources: [],
        }),
    domains: {
      ideation: 0.93,
      strategy: 0.92,
      architecture: 0.9,
      coding: 0.86,
      research: 0.9,
      math_science: 0.92,
      writing: 0.84,
      quick: 0.2,
    },
    costTier: 4,
    delegateLanes: ["deep"],
    coreCandidate: true,
    asOf: AS_OF,
  },
  {
    modelId: "openai/gpt-6.2-sol",
    summary:
      "OpenAI's cheaper everyday model (Artificial Analysis 57, max; $2/$10 per M), near Astra on coding.",
    strengths: ["Near-Astra coding at about a quarter of the price (FrontierCode 2.0 43.8%)"],
    weaknesses: ["More likely to leave important facts out of answers (Artificial Analysis)"],
    domains: {
      ideation: 0.78,
      strategy: 0.78,
      architecture: 0.8,
      coding: 0.84,
      research: 0.72,
      math_science: 0.8,
      writing: 0.74,
      quick: 0.55,
    },
    costTier: 2,
    delegateLanes: ["balanced"],
    coreCandidate: true,
    evidence: "independent",
    asOf: AS_OF,
    sources: [AA("gpt-6-2-astra-vs-gpt-6-2-sol")],
  },
  {
    modelId: "anthropic/claude-opus-5.5",
    summary:
      "Anthropic's flagship; leads agentic coding, computer use and knowledge work on Anthropic's tables, and 19 of 26 shared benchmarks against Sonnet 5.5.",
    strengths: [
      "Agentic coding and long multi-step work",
      "Careful knowledge work: legal, medical and research synthesis",
      "Independent second opinions on high-stakes conclusions",
    ],
    weaknesses: ["About twice Sonnet 5.5's price per token", "Slower than the balanced tier"],
    domains: {
      ideation: 0.88,
      strategy: 0.9,
      architecture: 0.92,
      coding: 0.94,
      research: 0.88,
      math_science: 0.86,
      writing: 0.9,
      quick: 0.2,
    },
    costTier: 3,
    delegateLanes: ["deep"],
    coreCandidate: true,
    evidence: "vendor",
    asOf: AS_OF,
    sources: [
      { title: "Anthropic: Claude Opus 5.5", url: "https://anthropic.com/news/claude-opus-5-5" },
      AA("claude-opus-5-5-vs-claude-sonnet-5-5"),
    ],
  },
  {
    modelId: "anthropic/claude-sonnet-5.5",
    summary:
      "Faster, cheaper complement to Opus 5.5; strong agentic coding (self-reported Terminal-Bench 70.6%, SWE-bench Pro 81.3%).",
    strengths: ["Implementation and debugging", "Balanced speed and quality for long threads"],
    weaknesses: ["Below Opus 5.5 on most shared benchmarks", "Benchmark scores swing with effort"],
    domains: {
      ideation: 0.8,
      strategy: 0.8,
      architecture: 0.86,
      coding: 0.92,
      research: 0.78,
      math_science: 0.76,
      writing: 0.86,
      quick: 0.5,
    },
    costTier: 2,
    delegateLanes: ["code"],
    coreCandidate: true,
    evidence: "vendor",
    asOf: AS_OF,
    sources: [
      {
        title: "Vellum: Claude Sonnet 5.5 benchmarks explained",
        url: "https://www.vellum.ai/blog/claude-sonnet-5-5-benchmarks-explained",
      },
    ],
  },
  {
    modelId: "moonshotai/kimi-k3.1-pro",
    summary:
      "Moonshot's flagship (Artificial Analysis 55; Humanity's Last Exam 52%, Terminal-Bench 67%; $10/M output).",
    strengths: ["Hard reasoning and knowledge questions", "Terminal and agentic tasks"],
    weaknesses: ["About 3x DeepSeek V4 Pro's price for similar breadth", "Slower output"],
    domains: {
      ideation: 0.76,
      strategy: 0.74,
      architecture: 0.78,
      coding: 0.82,
      research: 0.8,
      math_science: 0.82,
      writing: 0.7,
      quick: 0.3,
    },
    costTier: 3,
    delegateLanes: [],
    coreCandidate: true,
    evidence: "independent",
    asOf: AS_OF,
    sources: [AA("kimi-k3-1-pro-vs-deepseek-v4-pro")],
  },
  {
    modelId: "deepseek/deepseek-v4-pro",
    summary:
      "Low-cost generalist (Artificial Analysis 36; $0.67 per index task vs $2.11 for Kimi K3.1 Pro; 93 tok/s).",
    strengths: ["Very cheap per task", "Fast output"],
    weaknesses: [
      "Far behind on agentic terminal work (Terminal-Bench 14%)",
      "Lower intelligence index",
    ],
    domains: {
      ideation: 0.6,
      strategy: 0.58,
      architecture: 0.6,
      coding: 0.62,
      research: 0.58,
      math_science: 0.66,
      writing: 0.6,
      quick: 0.65,
    },
    costTier: 1,
    delegateLanes: [],
    coreCandidate: true,
    evidence: "independent",
    asOf: AS_OF,
    sources: [AA("kimi-k3-1-pro-vs-deepseek-v4-pro")],
  },
  {
    modelId: "anthropic/claude-haiku-5.5",
    summary: "Anthropic's fast tier; Auto's reflex model for short conversational turns.",
    strengths: ["Low latency", "Reliable short answers and reformatting"],
    weaknesses: ["Not for deep synthesis or hard reasoning"],
    domains: {
      ideation: 0.5,
      strategy: 0.5,
      architecture: 0.5,
      coding: 0.6,
      research: 0.45,
      math_science: 0.45,
      writing: 0.6,
      quick: 0.9,
    },
    costTier: 1,
    delegateLanes: ["fast"],
    coreCandidate: true,
    evidence: "unverified",
    asOf: AS_OF,
    sources: [],
  },
  {
    modelId: "google/gemini-3.5-flash-lite",
    summary: "Google's cheapest current tier ($0.30/$2.50 per M); Organic's ZDR routing picker.",
    strengths: ["Extraction, classification and summaries at very low cost"],
    weaknesses: ["Shallow reasoning"],
    domains: {
      ideation: 0.4,
      strategy: 0.4,
      architecture: 0.4,
      coding: 0.45,
      research: 0.45,
      math_science: 0.4,
      writing: 0.5,
      quick: 0.85,
    },
    costTier: 1,
    delegateLanes: ["fast"],
    coreCandidate: false,
    evidence: "unverified",
    asOf: AS_OF,
    sources: [],
  },
  {
    modelId: "openai/gpt-6-luna",
    summary: "OpenAI's smallest current tier ($0.10/$0.50 per M).",
    strengths: ["Near-free summaries, titles and reformatting"],
    weaknesses: ["Shallow reasoning"],
    domains: {
      ideation: 0.35,
      strategy: 0.35,
      architecture: 0.35,
      coding: 0.4,
      research: 0.35,
      math_science: 0.35,
      writing: 0.45,
      quick: 0.8,
    },
    costTier: 1,
    delegateLanes: ["fast"],
    coreCandidate: false,
    evidence: "unverified",
    asOf: AS_OF,
    sources: [],
  },
  {
    modelId: "moonshotai/kimi-k2.7-code",
    summary: "Moonshot's code-tuned model.",
    strengths: ["Self-contained code generation and review"],
    weaknesses: ["Narrow outside code"],
    domains: {
      ideation: 0.4,
      strategy: 0.4,
      architecture: 0.6,
      coding: 0.82,
      research: 0.4,
      math_science: 0.5,
      writing: 0.4,
      quick: 0.4,
    },
    costTier: 2,
    // Left the AI Gateway, so nothing can be handed to it.
    delegateLanes: [],
    coreCandidate: false,
    evidence: "unverified",
    asOf: AS_OF,
    sources: [],
  },
];

const BY_ID = new Map(MODEL_PROFILES.map((profile) => [profile.modelId, profile]));

export function modelProfileById(modelId: string): ModelProfile | undefined {
  return BY_ID.get(modelId);
}

/** One line per model for picker prompts: id, cost tier, evidence, summary. */
export function modelProfileDigest(profile: ModelProfile): string {
  return `${profile.modelId} [cost ${profile.costTier}/4, ${profile.evidence}, ${profile.asOf}] ${profile.summary}`;
}
