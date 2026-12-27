import { describe, expect, test } from "bun:test";

import { getTTSCacheKey } from "@/lib/tts/audio-cache";
import { ELEVENLABS_SYNTHESIS_SPEED } from "@/lib/tts/elevenlabs-synthesis-speed";
import { ELEVENLABS_V3_SPEECH_MODEL_ID } from "@/lib/tts/elevenlabs-v3-speech";
import { buildTtsV2CacheKey } from "@/lib/tts/tts-v2-cache-key";

describe("getTTSCacheKey (browser)", () => {
  test("defaults model to eleven_v3 and speed to the shared synthesis speed", async () => {
    const withDefaults = await getTTSCacheKey({ text: "hello" });
    const explicit = await getTTSCacheKey({
      text: "hello",
      model: ELEVENLABS_V3_SPEECH_MODEL_ID,
      speed: ELEVENLABS_SYNTHESIS_SPEED,
      skipTransform: false,
    });

    expect(withDefaults).toBe(explicit);
  });

  test("changes when model or speed changes", async () => {
    const base = await getTTSCacheKey({
      text: "hello",
      model: ELEVENLABS_V3_SPEECH_MODEL_ID,
      speed: ELEVENLABS_SYNTHESIS_SPEED,
    });
    const otherModel = await getTTSCacheKey({
      text: "hello",
      model: "eleven_multilingual_v2",
      speed: ELEVENLABS_SYNTHESIS_SPEED,
    });
    const otherSpeed = await getTTSCacheKey({
      text: "hello",
      model: ELEVENLABS_V3_SPEECH_MODEL_ID,
      speed: 1.0,
    });

    expect(otherModel).not.toBe(base);
    expect(otherSpeed).not.toBe(base);
  });
});

describe("buildTtsV2CacheKey (server)", () => {
  const baseInput = {
    text: "hello",
    skipTransform: false,
    modelId: ELEVENLABS_V3_SPEECH_MODEL_ID,
    voiceId: "19STyYD15bswVz51nqLf",
    speed: ELEVENLABS_SYNTHESIS_SPEED,
  };

  test("is stable for the same inputs", () => {
    expect(buildTtsV2CacheKey(baseInput)).toBe(buildTtsV2CacheKey(baseInput));
  });

  test("changes when model or speed changes", () => {
    const base = buildTtsV2CacheKey(baseInput);
    const otherModel = buildTtsV2CacheKey({
      ...baseInput,
      modelId: "eleven_multilingual_v2",
    });
    const otherSpeed = buildTtsV2CacheKey({
      ...baseInput,
      speed: 1.0,
    });

    expect(otherModel).not.toBe(base);
    expect(otherSpeed).not.toBe(base);
  });
});
