/**
 * Message / selected-text TTS playback bar — motion and transport constants.
 * Kept beside the effect per docs/design/README.md principle 4.
 */

/** Skip rewind / forward amount for the transport buttons. */
export const TTS_SKIP_SECONDS = 15;

/** Cycle order for the speed control. */
export const TTS_PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;
export type TtsPlaybackRate = (typeof TTS_PLAYBACK_RATES)[number];

/** Opacity / control reveal duration — matches Organic settle, honors reduced motion via CSS. */
export const TTS_CONTROL_FADE_MS = 160;

/** Default volume when the dock first opens for a clip. */
export const TTS_DEFAULT_VOLUME = 1;
