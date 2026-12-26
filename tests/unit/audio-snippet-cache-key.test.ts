import { describe, expect, test } from "bun:test";

import { getTTSCacheKey } from "@/lib/tts/audio-cache";
import { ELEVENLABS_SYNTHESIS_SPEED } from "@/lib/tts/elevenlabs-synthesis-speed";

describe("AudioSnippet ElevenLabs cache key", () => {
  test("keeps distinct voices separate and normalizes the default", async () => {
    const clip = { text: "A recorded line", model: "eleven_flash_v2_5" };
    const first = await getTTSCacheKey({ ...clip, voiceId: "one" });
    const second = await getTTSCacheKey({ ...clip, voiceId: "two" });

    expect(first).not.toBe(second);
    expect(await getTTSCacheKey(clip)).toBe(await getTTSCacheKey({ ...clip, voiceId: "default" }));
  });

  test("includes flash model and shared synthesis speed (not the v3 read-aloud default alone)", async () => {
    const snippetKey = await getTTSCacheKey({
      text: "Take a moment and zoom out.",
      model: "eleven_flash_v2_5",
      skipTransform: true,
      speed: ELEVENLABS_SYNTHESIS_SPEED,
    });
    const withoutSpeed = await getTTSCacheKey({
      text: "Take a moment and zoom out.",
      model: "eleven_flash_v2_5",
      skipTransform: true,
      speed: 1.0,
    });
    const v3Default = await getTTSCacheKey({
      text: "Take a moment and zoom out.",
      skipTransform: true,
    });

    expect(snippetKey).not.toBe(withoutSpeed);
    expect(snippetKey).not.toBe(v3Default);
  });
});
