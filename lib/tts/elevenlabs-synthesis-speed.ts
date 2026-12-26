/**
 * Shared ElevenLabs synthesis speed for message read-aloud and related TTS routes.
 * Official API range is 0.7–1.2 (1.0 = natural pace). Slightly above 1.0 for snappier delivery;
 * client playback-rate controls remain separate.
 */
export const ELEVENLABS_SYNTHESIS_SPEED = 1.08 as const;

export const ELEVENLABS_SYNTHESIS_SPEED_MIN = 0.7 as const;
export const ELEVENLABS_SYNTHESIS_SPEED_MAX = 1.2 as const;

export function isElevenLabsSynthesisSpeedInRange(speed: number): boolean {
  return (
    Number.isFinite(speed) &&
    speed >= ELEVENLABS_SYNTHESIS_SPEED_MIN &&
    speed <= ELEVENLABS_SYNTHESIS_SPEED_MAX
  );
}
