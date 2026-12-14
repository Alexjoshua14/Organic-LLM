/**
 * Shared composer media drawer: live voice wins the chrome; read-aloud must not play
 * (or keep playing) while that chrome is hidden. Mic consent stays on the voice session.
 */
export type VoiceMediaDrawerOccupancy = {
  connected?: boolean;
  connecting?: boolean;
  paused?: boolean;
  suppressHostBar?: boolean;
} | null;

export function voiceOccupiesMediaDrawer(voice: VoiceMediaDrawerOccupancy): boolean {
  return Boolean(
    voice && (voice.connected || voice.connecting || voice.paused) && !voice.suppressHostBar
  );
}
