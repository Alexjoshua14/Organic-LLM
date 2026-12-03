/**
 * Thread tuning: per-thread settings the owner writes in plain words. Two kinds share one panel,
 * one intake pipeline, and one signed-token format:
 *
 * - **intent**: the line of thought ("Ideating advanced tech product"). Auto pins a core model
 *   for it, and that model gets a brief: who it is, why Organic chose it, when to delegate.
 * - **persona**: how the thread's model should respond ("Be more concise"). Another model merges
 *   each instruction into a short persona block that rides in the system prompt.
 *
 * Client-safe: no server imports.
 */

export const THREAD_TUNING_KINDS = ["intent", "persona"] as const;
export type ThreadTuningKind = (typeof THREAD_TUNING_KINDS)[number];

/** Work domains the core-model picker scores against. Keep in step with model profiles. */
export const INTENT_DOMAINS = [
  "ideation",
  "strategy",
  "architecture",
  "coding",
  "research",
  "math_science",
  "writing",
  "quick",
] as const;
export type IntentDomain = (typeof INTENT_DOMAINS)[number];
export type IntentDomainWeights = Partial<Record<IntentDomain, number>>;

/** How much raw intelligence the line of thought needs; sets how much cost counts against a model. */
export const INTENT_DEPTHS = ["light", "standard", "deep"] as const;
export type IntentDepth = (typeof INTENT_DEPTHS)[number];

/** What the client shows for a pinned intent. The signed token carries the same fields. */
export type ThreadIntentView = {
  label: string;
  summary: string;
  modelId: string;
  modelName: string;
  why: string;
};

export type ThreadPersonaView = {
  /** Short bullet lines, newest preferences merged in. */
  text: string;
  /** What the latest instruction changed, for the panel. */
  lastChange: string;
};

/** Caps shared by the client composer and the server schema. */
/** Generous: intents are often dictated, and Jev compresses them to a label anyway. */
export const INTENT_INPUT_MAX_CHARS = 2_000;
export const PERSONA_INPUT_MAX_CHARS = 600;
export const PERSONA_TEXT_MAX_CHARS = 1_200;
export const INTENT_SUMMARY_MAX_CHARS = 240;
export const INTENT_WHY_MAX_CHARS = 720;
/** Signed tokens ride in every chat request; keep them small. */
export const THREAD_TUNING_TOKEN_MAX_CHARS = 4_096;
