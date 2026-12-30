/**
 * Model cost table and cost computation for LLM rate limiting.
 * Prices in USD per million tokens (input / output). Update from provider pricing pages as needed.
 */

export type Usage = {
  promptTokens?: number;
  completionTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  cachedInputTokens?: number;
  /** Cached audio is a subset of audioInputTokens, separate from cached text. */
  cachedAudioInputTokens?: number;
  /** AI SDK usage, before conversion to the flat ledger shape. */
  inputTokenDetails?: { cacheReadTokens?: number };
  totalTokens?: number;
  /** Realtime audio input tokens (≈1 token / 100ms user audio). */
  audioInputTokens?: number;
  /** Realtime audio output tokens (≈1 token / 50ms assistant audio). */
  audioOutputTokens?: number;
};

/** Input and output cost per million tokens (USD). */
export type ModelCost = {
  inputPerMillion: number;
  outputPerMillion: number;
  /** Prompt cache read pricing when the provider reports cached input tokens. */
  cachedInputPerMillion?: number;
  /** Realtime audio input cost per million tokens (USD). */
  audioInputPerMillion?: number;
  cachedAudioInputPerMillion?: number;
  /** Realtime audio output cost per million tokens (USD). */
  audioOutputPerMillion?: number;
};

/** Default cost when model is unknown (conservative: ~GPT-5 Mini). */
const DEFAULT_COST: ModelCost = {
  inputPerMillion: 0.25,
  outputPerMillion: 2.0,
};

/**
 * Base prices per million tokens (USD). Gateway estimates exclude provider-specific
 * surcharges and long-context tiers.
 * Keys match concrete gateway ids (catalog `ChatModel.id` and retired SKUs).
 */
const MODEL_COSTS: Record<string, ModelCost> = {
  "typesafe-ai/jev": { inputPerMillion: 0.042, outputPerMillion: 0 },
  "openai/gpt-6.2-astra": {
    inputPerMillion: 8.0,
    outputPerMillion: 40.0,
    cachedInputPerMillion: 0.4,
  },
  "openai/gpt-6.3-astra": {
    inputPerMillion: 8.0,
    outputPerMillion: 40.0,
    cachedInputPerMillion: 0.4,
  },
  "openai/gpt-6.2-sol": {
    inputPerMillion: 2.0,
    outputPerMillion: 10.0,
    cachedInputPerMillion: 0.1,
  },
  "openai/gpt-6.1-sol": {
    inputPerMillion: 2.0,
    outputPerMillion: 10.0,
    cachedInputPerMillion: 0.1,
  },
  "openai/gpt-6.1-terra": {
    inputPerMillion: 1.0,
    outputPerMillion: 5.0,
    cachedInputPerMillion: 0.05,
  },
  "openai/gpt-6-astra": {
    inputPerMillion: 10.0,
    outputPerMillion: 50.0,
    cachedInputPerMillion: 1.0,
  },
  "openai/gpt-6-sol": {
    inputPerMillion: 2.0,
    outputPerMillion: 10.0,
    cachedInputPerMillion: 0.2,
  },
  "openai/gpt-6-luna": {
    inputPerMillion: 0.1,
    outputPerMillion: 0.5,
    cachedInputPerMillion: 0.01,
  },
  "openai/gpt-5.6-sol": { inputPerMillion: 2.0, outputPerMillion: 10.0 },
  "openai/gpt-5.6-terra": { inputPerMillion: 2.0, outputPerMillion: 12.0 },
  "openai/gpt-5.6-luna": { inputPerMillion: 0.2, outputPerMillion: 1.2 },
  "openai/gpt-5.5": { inputPerMillion: 5.0, outputPerMillion: 30.0 },
  "openai/gpt-5.5-pro": { inputPerMillion: 30.0, outputPerMillion: 180.0 },
  "openai/gpt-5.4": { inputPerMillion: 2.5, outputPerMillion: 15.0 },
  "openai/gpt-5.4-mini": { inputPerMillion: 0.75, outputPerMillion: 4.5 },
  "openai/gpt-5.4-nano": { inputPerMillion: 0.2, outputPerMillion: 1.25 },
  "openai/gpt-5.2": { inputPerMillion: 1.25, outputPerMillion: 10.0 },
  "openai/gpt-5": { inputPerMillion: 1.25, outputPerMillion: 10.0 },
  "openai/gpt-4o": { inputPerMillion: 2.5, outputPerMillion: 10.0 },
  "openai/gpt-4o-mini": {
    inputPerMillion: 0.15,
    outputPerMillion: 0.6,
    cachedInputPerMillion: 0.075,
  },
  "openai/gpt-4-turbo": { inputPerMillion: 10.0, outputPerMillion: 30.0 },
  "google/gemini-4-argon": {
    inputPerMillion: 4.0,
    outputPerMillion: 20.0,
    cachedInputPerMillion: 0.2,
  },
  "google/gemini-4-carbon": {
    inputPerMillion: 4.0,
    outputPerMillion: 20.0,
    cachedInputPerMillion: 0.2,
  },
  "google/gemini-helium": {
    inputPerMillion: 1.5,
    outputPerMillion: 7.5,
    cachedInputPerMillion: 0.075,
  },
  "google/gemini-4-hydrogen": {
    inputPerMillion: 1.5,
    outputPerMillion: 7.5,
    cachedInputPerMillion: 0.075,
  },
  "google/gemini-4-neon": {
    inputPerMillion: 3.0,
    outputPerMillion: 15.0,
    cachedInputPerMillion: 0.15,
  },
  "google/gemini-3.1-pro-preview": { inputPerMillion: 2.0, outputPerMillion: 12.0 },
  "google/gemini-3.8-flash": {
    inputPerMillion: 0.75,
    outputPerMillion: 3.75,
    cachedInputPerMillion: 0.075,
  },
  "google/gemini-3.7-flash": { inputPerMillion: 0.75, outputPerMillion: 3.75 },
  "google/gemini-3.6-flash": { inputPerMillion: 1.5, outputPerMillion: 7.5 },
  "google/gemini-3.5-flash": { inputPerMillion: 1.5, outputPerMillion: 9.0 },
  "google/gemini-3-flash": {
    inputPerMillion: 0.5,
    outputPerMillion: 3.0,
    cachedInputPerMillion: 0.05,
  },
  "google/gemini-3.5-flash-lite": {
    inputPerMillion: 0.3,
    outputPerMillion: 2.5,
    cachedInputPerMillion: 0.03,
  },
  "google/gemini-3.1-flash-lite": {
    inputPerMillion: 0.25,
    outputPerMillion: 1.5,
    cachedInputPerMillion: 0.03,
  },
  "google/gemini-2.5-flash-lite": {
    inputPerMillion: 0.1,
    outputPerMillion: 0.4,
    cachedInputPerMillion: 0.01,
  },
  "anthropic/claude-opus-5.6": {
    inputPerMillion: 4.0,
    outputPerMillion: 20.0,
    cachedInputPerMillion: 0.2,
  },
  "anthropic/claude-opus-5.5": {
    inputPerMillion: 4.0,
    outputPerMillion: 20.0,
    cachedInputPerMillion: 0.2,
  },
  "anthropic/claude-opus-5": { inputPerMillion: 5.0, outputPerMillion: 25.0 },
  "anthropic/claude-opus-4.8": { inputPerMillion: 5.0, outputPerMillion: 25.0 },
  "anthropic/claude-fable-5.2": {
    inputPerMillion: 8.0,
    outputPerMillion: 40.0,
    cachedInputPerMillion: 0.2,
  },
  "anthropic/claude-fable-5.1": { inputPerMillion: 10.0, outputPerMillion: 50.0 },
  "anthropic/claude-fable-5": { inputPerMillion: 10.0, outputPerMillion: 50.0 },
  "anthropic/claude-opus-4.7": { inputPerMillion: 5.0, outputPerMillion: 25.0 },
  "anthropic/claude-sonnet-5.6": {
    inputPerMillion: 2.0,
    outputPerMillion: 10.0,
    cachedInputPerMillion: 0.1,
  },
  "anthropic/claude-sonnet-5.5": {
    inputPerMillion: 2.0,
    outputPerMillion: 10.0,
    cachedInputPerMillion: 0.1,
  },
  "anthropic/claude-sonnet-5": { inputPerMillion: 2.0, outputPerMillion: 10.0 },
  "anthropic/claude-sonnet-4.6": { inputPerMillion: 3.0, outputPerMillion: 15.0 },
  "anthropic/claude-haiku-5.5": {
    inputPerMillion: 0.1,
    outputPerMillion: 0.5,
    cachedInputPerMillion: 0.01,
  },
  "anthropic/claude-haiku-4.5": { inputPerMillion: 1.0, outputPerMillion: 5.0 },
  "perplexity/sonar": { inputPerMillion: 0.25, outputPerMillion: 2.5 },
  "perplexity/sonar-pro": { inputPerMillion: 1.0, outputPerMillion: 1.0 },
  "perplexity/sonar-reasoning-pro": { inputPerMillion: 3.0, outputPerMillion: 15.0 },
  "moonshotai/kimi-k3.2-flash": {
    inputPerMillion: 0.3,
    outputPerMillion: 1.2,
    cachedInputPerMillion: 0.006,
  },
  "moonshotai/kimi-k3.1-pro": {
    inputPerMillion: 2.0,
    outputPerMillion: 10.0,
    cachedInputPerMillion: 0.2,
  },
  "moonshotai/kimi-k3": { inputPerMillion: 3.0, outputPerMillion: 15.0 },
  "moonshotai/kimi-k2.7-code": { inputPerMillion: 0.95, outputPerMillion: 4.0 },
  "moonshotai/kimi-k2.6": {
    inputPerMillion: 0.95,
    outputPerMillion: 4.0,
    cachedInputPerMillion: 0.19,
  },
  "deepseek/deepseek-v4-pro": {
    inputPerMillion: 1.32,
    outputPerMillion: 3.96,
    cachedInputPerMillion: 0.132,
  },
  "deepseek/deepseek-v4.1-flash-1214": {
    inputPerMillion: 0.25,
    outputPerMillion: 1.0,
    cachedInputPerMillion: 0.005,
  },
  "deepseek/deepseek-v4.1-flash": {
    inputPerMillion: 0.3,
    outputPerMillion: 1.2,
    cachedInputPerMillion: 0.007,
  },
  "deepseek/deepseek-v4-flash": { inputPerMillion: 0.13, outputPerMillion: 0.26 },
  "deepseek/deepseek-v3.2": { inputPerMillion: 0.28, outputPerMillion: 0.42 },
  "openai/gpt-oss-120b": {
    inputPerMillion: 0.1,
    outputPerMillion: 0.5,
    cachedInputPerMillion: 0.1,
  },
  "openai/gpt-oss-20b": { inputPerMillion: 0.03, outputPerMillion: 0.14 },
  // OpenAI Realtime (audio + text). Prefer mini while developing.
  "openai/gpt-realtime-mini": {
    inputPerMillion: 0.6,
    outputPerMillion: 2.4,
    cachedInputPerMillion: 0.06,
    audioInputPerMillion: 10.0,
    cachedAudioInputPerMillion: 0.3,
    audioOutputPerMillion: 20.0,
  },
  "openai/gpt-realtime": {
    inputPerMillion: 4.0,
    outputPerMillion: 16.0,
    cachedInputPerMillion: 0.4,
    audioInputPerMillion: 32.0,
    cachedAudioInputPerMillion: 0.4,
    audioOutputPerMillion: 64.0,
  },
  "openai/gpt-realtime-2.1-mini": {
    inputPerMillion: 0.6,
    outputPerMillion: 2.4,
    cachedInputPerMillion: 0.06,
    audioInputPerMillion: 10.0,
    cachedAudioInputPerMillion: 0.3,
    audioOutputPerMillion: 20.0,
  },
  "openai/gpt-realtime-2.1": {
    inputPerMillion: 4.0,
    outputPerMillion: 16.0,
    cachedInputPerMillion: 0.4,
    audioInputPerMillion: 32.0,
    cachedAudioInputPerMillion: 0.4,
    audioOutputPerMillion: 64.0,
  },
};

/** Admission requires an explicit price. The reporting fallback cannot bound a bill. */
export function hasModelCost(modelId: string): boolean {
  return Object.hasOwn(MODEL_COSTS, modelId);
}

/** The listed price for a model, or undefined when the table has no row for it (no default). */
export function listedModelCost(modelId: string): ModelCost | undefined {
  return MODEL_COSTS[modelId];
}

/**
 * Get cost config for a model. Returns default for unknown models.
 * Cached input rates follow common provider discounts when not listed explicitly.
 */
export function getModelCost(modelId: string): ModelCost {
  const base = MODEL_COSTS[modelId] ?? DEFAULT_COST;

  if (base.cachedInputPerMillion !== undefined) return base;
  if (modelId.startsWith("openai/")) {
    return { ...base, cachedInputPerMillion: base.inputPerMillion * 0.5 };
  }
  if (modelId.startsWith("anthropic/")) {
    return { ...base, cachedInputPerMillion: base.inputPerMillion * 0.1 };
  }
  if (modelId.startsWith("google/")) {
    return { ...base, cachedInputPerMillion: base.inputPerMillion * 0.25 };
  }

  return base;
}

/**
 * Compute cost in rate-limit units from usage and model.
 * Unit: 10_000 units = $1 (so 1 unit = $0.0001). Returns integer for Upstash rate.
 */
export function computeCost(modelId: string, usage: Usage): number {
  const dollars = computeUsageCostUsd(modelId, usage);

  return Math.max(0, Math.ceil(dollars * 10_000));
}

/** Cost in USD from usage and model (same pricing table as rate limits). */
export function computeUsageCostUsd(modelId: string, usage: Usage): number {
  const cost = getModelCost(modelId);
  const input = usage.promptTokens ?? usage.inputTokens ?? 0;
  const output = usage.completionTokens ?? usage.outputTokens ?? 0;
  const cached = Math.min(
    input,
    Math.max(0, usage.inputTokenDetails?.cacheReadTokens ?? usage.cachedInputTokens ?? 0)
  );
  const uncachedInput = Math.max(0, input - cached);
  const audioIn = usage.audioInputTokens ?? 0;
  const cachedAudio = Math.min(audioIn, Math.max(0, usage.cachedAudioInputTokens ?? 0));
  const audioOut = usage.audioOutputTokens ?? 0;

  const inputCost = (uncachedInput / 1_000_000) * cost.inputPerMillion;
  const cachedCost =
    cached > 0 ? (cached / 1_000_000) * (cost.cachedInputPerMillion ?? cost.inputPerMillion) : 0;
  const outputCost = (output / 1_000_000) * cost.outputPerMillion;
  const audioInCost =
    audioIn > 0 && cost.audioInputPerMillion !== undefined
      ? ((audioIn - cachedAudio) / 1_000_000) * cost.audioInputPerMillion +
        (cachedAudio / 1_000_000) * (cost.cachedAudioInputPerMillion ?? cost.audioInputPerMillion)
      : 0;
  const audioOutCost =
    audioOut > 0 && cost.audioOutputPerMillion !== undefined
      ? (audioOut / 1_000_000) * cost.audioOutputPerMillion
      : 0;

  return inputCost + cachedCost + outputCost + audioInCost + audioOutCost;
}

/**
 * Conservative wall-clock minute estimate for Realtime when token events lag.
 * Assumes ~50/50 user/assistant speech within the minute.
 */
export function estimateRealtimeMinuteCostUsd(modelId: string): number {
  const id = normalizeRealtimeModelId(modelId);
  const cost = getModelCost(id);
  const textPad = 200;
  const audioInPerMin = 300; // 30s user @ 1 tok/100ms
  const audioOutPerMin = 600; // 30s assistant @ 1 tok/50ms

  if (cost.audioInputPerMillion === undefined || cost.audioOutputPerMillion === undefined) {
    return computeUsageCostUsd(id, {
      inputTokens: textPad + audioInPerMin,
      outputTokens: textPad + audioOutPerMin,
    });
  }

  return computeUsageCostUsd(id, {
    inputTokens: textPad,
    outputTokens: textPad,
    audioInputTokens: audioInPerMin,
    audioOutputTokens: audioOutPerMin,
  });
}

/** Normalize Realtime model ids to `openai/...` pricing keys. */
export function normalizeRealtimeModelId(modelId: string): string {
  if (modelId.startsWith("openai/")) return modelId;

  return `openai/${modelId}`;
}

/** Cost units for Upstash: 10_000 units = $1. */
export function costUnitsFromUsd(usd: number): number {
  return Math.max(0, Math.ceil(usd * 10_000));
}

/** When the MODEL_COSTS table was last reviewed (update with pricing changes). */
export const MODEL_PRICING_AS_OF = "2026-12-28";
