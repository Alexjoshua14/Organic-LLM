import { createHash } from "crypto";

/**
 * Server-side cache key for `/api/ai/tts-v2` NDJSON streams.
 * Includes model, voice, and synthesis speed so a settings change cannot replay stale audio.
 */
export function buildTtsV2CacheKey(input: {
  text: string;
  skipTransform: boolean;
  modelId: string;
  voiceId: string;
  speed: number;
}): string {
  const key = [
    input.text,
    input.skipTransform ? "raw" : "processed",
    input.modelId,
    input.voiceId,
    `speed=${input.speed}`,
  ].join(":");

  return createHash("sha256").update(key).digest("hex");
}
