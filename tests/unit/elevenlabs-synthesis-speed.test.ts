import { describe, expect, test } from "bun:test";
import { readFileSync } from "fs";
import { join } from "path";

import {
  ELEVENLABS_SYNTHESIS_SPEED,
  ELEVENLABS_SYNTHESIS_SPEED_MAX,
  ELEVENLABS_SYNTHESIS_SPEED_MIN,
  isElevenLabsSynthesisSpeedInRange,
} from "@/lib/tts/elevenlabs-synthesis-speed";

describe("ELEVENLABS_SYNTHESIS_SPEED", () => {
  test("is 1.08 and within the official 0.7–1.2 range", () => {
    expect(ELEVENLABS_SYNTHESIS_SPEED).toBe(1.08);
    expect(isElevenLabsSynthesisSpeedInRange(ELEVENLABS_SYNTHESIS_SPEED)).toBe(true);
    expect(ELEVENLABS_SYNTHESIS_SPEED).toBeGreaterThanOrEqual(ELEVENLABS_SYNTHESIS_SPEED_MIN);
    expect(ELEVENLABS_SYNTHESIS_SPEED).toBeLessThanOrEqual(ELEVENLABS_SYNTHESIS_SPEED_MAX);
  });

  test("rejects speeds outside the official range", () => {
    expect(isElevenLabsSynthesisSpeedInRange(0.69)).toBe(false);
    expect(isElevenLabsSynthesisSpeedInRange(1.21)).toBe(false);
    expect(isElevenLabsSynthesisSpeedInRange(Number.NaN)).toBe(false);
  });
});

describe("installed @ai-sdk/elevenlabs speed forwarding", () => {
  test("maps generateSpeech speed into voice_settings.speed", () => {
    const src = readFileSync(
      join(process.cwd(), "node_modules/@ai-sdk/elevenlabs/src/elevenlabs-speech-model.ts"),
      "utf8"
    );

    expect(src).toContain("if (speed != null) {");
    expect(src).toContain("voiceSettings.speed = speed");
    expect(src).toContain("requestBody.voice_settings = voiceSettings");
  });
});
