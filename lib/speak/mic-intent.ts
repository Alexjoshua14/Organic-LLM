/**
 * What this browser last knew about the microphone on the current call.
 *
 * A reload throws away mute and the wake phrase, and reconnecting opens a live microphone. So only
 * a call recorded here as live may rejoin without a user gesture. A muted or background call, a
 * call this browser never ran, and unreadable storage all stay closed.
 */
const MIC_INTENT_KEY = "ol:speak:mic-intent";

export type MicIntent = "live" | "held";

/** `startedAt` names the logical call, so a rejoined call keeps its record. */
export function recordMicIntent(startedAt: number, intent: MicIntent) {
  try {
    // Remove first: if the write then fails, nothing still claims the call is safe to reopen.
    localStorage.removeItem(MIC_INTENT_KEY);
    localStorage.setItem(MIC_INTENT_KEY, `${startedAt}:${intent}`);
  } catch {
    // `readMicIntent` then finds nothing, so no call rejoins on its own.
  }
}

export function readMicIntent(startedAt: number): MicIntent | null {
  try {
    const value = localStorage.getItem(MIC_INTENT_KEY);

    if (value === `${startedAt}:live`) return "live";

    return value === `${startedAt}:held` ? "held" : null;
  } catch {
    return null;
  }
}
