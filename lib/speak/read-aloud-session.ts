import type { TTSError } from "@/hooks/use-tts";

/**
 * Read aloud's own session: which passage is being read and what the listener can do about it.
 *
 * `useTTS` status describes one audio clip, and several of its values ("readyToPlay", "ready")
 * mean different things at different moments. The stage needs a steadier answer to "is something
 * playing, and can I stop it?", so it keeps this model and treats the hook's events as inputs.
 * Pure, so every transition is unit-tested without audio.
 */

export type ReadAloudPhase = "idle" | "preparing" | "playing" | "paused" | "error";

export type ReadAloudFailure = TTSError["kind"] | "playback";

export type ReadAloudSession = {
  phase: ReadAloudPhase;
  /** The passages of the current run; empty when idle. */
  passages: string[];
  /** Index of the passage being prepared, played, paused or that failed. */
  index: number;
  /** Paused because the browser refused autoplay; Play starts it. */
  blocked: boolean;
  failure: ReadAloudFailure | null;
  /** HTTP status of a failed request, when there was one. */
  httpStatus: number | null;
  /** The last run reached the end of its final passage. Cleared by the next action. */
  finished: boolean;
};

export type ReadAloudEvent =
  | { type: "start"; passages: string[] }
  | { type: "stop" }
  | { type: "retry" }
  | { type: "audio-playing" }
  | { type: "audio-paused" }
  | { type: "audio-ended" }
  | { type: "audio-failed"; error: TTSError | { kind: "playback" } };

/** What the stage must do to the audio after a transition. */
export type ReadAloudCommand =
  | { type: "speak"; index: number; text: string }
  /** Silence and release the element, and cancel anything in flight. */
  | { type: "halt" }
  /** Audio is playing with no session to show it: stop it rather than play unseen. */
  | { type: "silence" };

export const IDLE_READ_ALOUD: ReadAloudSession = {
  phase: "idle",
  passages: [],
  index: 0,
  blocked: false,
  failure: null,
  httpStatus: null,
  finished: false,
};

export function isReadAloudActive(session: ReadAloudSession): boolean {
  return session.phase !== "idle";
}

export function readAloudTransition(
  session: ReadAloudSession,
  event: ReadAloudEvent
): { session: ReadAloudSession; command?: ReadAloudCommand } {
  switch (event.type) {
    case "start": {
      const passages = event.passages.filter((passage) => passage.trim().length > 0);

      // One run at a time: a second press while one is loading must not buy a second synthesis.
      if (isReadAloudActive(session) || passages.length === 0) return { session };

      return {
        session: { ...IDLE_READ_ALOUD, phase: "preparing", passages },
        command: { type: "speak", index: 0, text: passages[0]! },
      };
    }

    case "stop":
      return { session: IDLE_READ_ALOUD, command: { type: "halt" } };

    case "retry": {
      if (session.phase !== "error") return { session };

      return {
        session: { ...session, phase: "preparing", failure: null, httpStatus: null },
        command: { type: "speak", index: session.index, text: session.passages[session.index]! },
      };
    }

    case "audio-playing":
      if (!isReadAloudActive(session)) return { session, command: { type: "silence" } };
      if (session.phase === "error") return { session };

      return { session: { ...session, phase: "playing", blocked: false } };

    case "audio-paused":
      // Pausing only means something once there is audio. During preparation the element can
      // report a pause as it swaps sources; that is not the listener pausing.
      if (session.phase !== "playing") return { session };

      return { session: { ...session, phase: "paused" } };

    case "audio-ended": {
      if (session.phase !== "playing" && session.phase !== "paused") return { session };

      const next = session.index + 1;

      if (next < session.passages.length) {
        return {
          session: { ...session, phase: "preparing", index: next, blocked: false },
          command: { type: "speak", index: next, text: session.passages[next]! },
        };
      }

      return { session: { ...IDLE_READ_ALOUD, finished: true }, command: { type: "halt" } };
    }

    case "audio-failed": {
      if (!isReadAloudActive(session)) return { session };

      if (event.error.kind === "playback-blocked") {
        // The clip is loaded; the browser wants a tap before it plays.
        return { session: { ...session, phase: "paused", blocked: true } };
      }

      // An HTTP / network detail can follow the generic element error; keep the most specific.
      const httpStatus = event.error.kind === "http" ? event.error.httpStatus : null;

      if (session.phase === "error" && event.error.kind === "playback") return { session };

      return {
        session: {
          ...session,
          phase: "error",
          blocked: false,
          failure: event.error.kind,
          httpStatus,
        },
      };
    }
  }
}

/** One line for the dock and screen readers. Honest: only states the session can know. */
export function readAloudStatusLine(session: ReadAloudSession): string {
  const total = session.passages.length;
  const of = total > 1 ? ` ${session.index + 1} of ${total}` : "";

  switch (session.phase) {
    case "idle":
      return session.finished ? "Finished reading." : "";
    case "preparing":
      return total > 1 ? `Preparing passage${of}…` : "Preparing audio…";
    case "playing":
      return total > 1 ? `Reading passage${of}` : "Reading aloud";
    case "paused":
      if (session.blocked) return "Ready. Press Play to listen.";

      return total > 1 ? `Paused on passage${of}` : "Paused";
    case "error":
      return readAloudFailureMessage(session);
  }
}

export function readAloudFailureMessage(session: ReadAloudSession): string {
  const total = session.passages.length;
  const which = total > 1 ? `passage ${session.index + 1} of ${total}` : "this text";

  if (session.failure === "http") {
    if (session.httpStatus === 401) return "Your session ended. Sign in again to use Read aloud.";
    if (session.httpStatus === 429)
      return "You've reached the read-aloud limit for now. Try again later.";
    if (session.httpStatus === 503) return "Read aloud isn't available right now.";

    return `Couldn't prepare ${which}. Try again.`;
  }
  if (session.failure === "network")
    return `The connection dropped while preparing ${which}. Try again.`;

  return `Couldn't play ${which}. Try again.`;
}
