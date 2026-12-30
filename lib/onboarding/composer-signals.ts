/**
 * What one composer just did, for composer lessons. CoreInput emits at the points where an
 * action is accepted (a send, a command, a toggle the person chose, an attached thread); the
 * lesson layer listens. Emitting costs nothing when no lesson is listening.
 */

export type ComposerToggleField = "webSearch" | "memories";

export type ComposerSignal =
  /** A message was accepted for sending. `via: "key"` when the send key sent it. */
  | { type: "sent"; via: "key" | "button"; text: string }
  /** A slash command ran instead of a send. */
  | { type: "slash"; name: string }
  /** The person changed a toggle. Settings applied for them (a thread's saved state) never emit. */
  | { type: "toggle"; field: ComposerToggleField; on: boolean }
  /** A thread was attached, from the + menu or a paste. */
  | { type: "thread-reference" }
  /** The compact layout's Options panel opened or closed. */
  | { type: "options"; open: boolean };

export type ComposerSignalListener = (signal: ComposerSignal) => void;

export type ComposerSignals = {
  emit: (signal: ComposerSignal) => void;
  subscribe: (listener: ComposerSignalListener) => () => void;
};

export function createComposerSignals(): ComposerSignals {
  const listeners = new Set<ComposerSignalListener>();

  return {
    emit(signal) {
      for (const listener of [...listeners]) listener(signal);
    },
    subscribe(listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** A message that starts "btw" (any case, then a space, comma or colon) asked something aside. */
export function startsWithBtw(text: string): boolean {
  return /^\s*btw\b[\s,:-]/i.test(text);
}
