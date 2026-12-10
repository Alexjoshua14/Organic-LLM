/**
 * Session-wide Realtime knobs shared by every Speak mint (Speak, Jev, classic Stage, persona,
 * Arcadia seeds). Kept out of the route file so the route stays a handler and the values are
 * unit-testable.
 *
 * Output audio is 1 token per 50 ms; transcript text tokens also count (~25–33% over audio's
 * 20 tokens/s). 2,000 is a ceiling of about 75–80 seconds of speech — room for a four-to-eight
 * sentence walk-through with margin. Length rules still live in the voice prompts; this is only
 * the hard stop.
 */
export const SPEAK_REALTIME_MAX_OUTPUT_TOKENS = 2_000;
