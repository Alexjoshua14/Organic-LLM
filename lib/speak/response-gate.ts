import type { VoiceTransport } from "@/lib/speak/transport/voice-transport";

/**
 * How long a deferred `response.create` waits for the active response to finish before it is
 * sent anyway. Long enough for a spoken reply to finish generating (generation runs well ahead of
 * playback); short enough that a lost `response.done` never leaves the voice silent. Each audio
 * delta restarts the wait, so a long reply still streaming never trips it.
 */
export const RESPONSE_GATE_FALLBACK_MS = 8_000;

/** The Realtime error code for a `response.create` sent while a response is still in progress. */
export const ACTIVE_RESPONSE_ERROR_CODE = "conversation_already_has_active_response";

/** Marks the `event_id` of each create the gate sends, so an error it provokes can be traced. */
export const RESPONSE_GATE_EVENT_PREFIX = "gate_create_";

/**
 * What the model gets when a tool fetch throws or a non-OK response has no `modelResult`. Saying
 * nothing leaves the voice silent after the call; this lets it tell the user and move on.
 */
export const TOOL_CALL_FAILED_RESULT = {
  ok: false as const,
  error: "The request may not have finished. Don't retry unless the user asks.",
};

export type ResponseGate = {
  /** Ask for a response on `transport`: now if none is active, else once the active one ends. */
  request(transport: VoiceTransport): boolean;
  /** A response started (`response.created` or its audio). Restarts a deferred request's wait. */
  started(): void;
  /**
   * A response ended (`response.done`, cancelled ones included). Sends a deferred request, and
   * returns true when it did.
   */
  finished(): boolean;
  /** The server refused a create because a response was active: queue it again. */
  rejected(): void;
  /**
   * The server refused the create sent as `clientEventId` for another reason: nothing is active,
   * so the next request goes straight out. False when the error was not about our last create.
   */
  failed(clientEventId: string | null): boolean;
  /** The user started talking: hold any deferred request so it cannot speak over them. */
  speechStarted(): void;
  /**
   * The user stopped talking. With `autoResponse` (`create_response: true`) the server answers on
   * its own and that response sees every queued output, so the deferred request is dropped.
   * Otherwise it stays queued for the persona's own request, the next `finished()`, or the wait.
   */
  speechStopped(autoResponse: boolean): void;
  /** Drop a deferred request without sending it; the caller decides whether to ask again. */
  cancelPending(): void;
  /** Teardown or reconnect: drop any deferred request so it never reaches another session. */
  reset(): void;
};

/**
 * One owner for every `response.create` a voice call sends. The Realtime API allows one response
 * at a time, so a tool result that lands while the model is still answering (a fast tool, or the
 * user speaking during a slow one) is deferred, and several results share one create. Nothing is
 * sent while the user speaks: a barge-in cancels the active response, and a create flushed by
 * that `response.done` would talk over them and answer twice.
 */
export function createResponseGate(opts: {
  /** The live transport; a deferred request bound to any other transport is dropped. */
  current: () => VoiceTransport | null;
  fallbackMs?: number;
}): ResponseGate {
  const fallbackMs = opts.fallbackMs ?? RESPONSE_GATE_FALLBACK_MS;
  let active = false;
  let speaking = false;
  let pending: VoiceTransport | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let seq = 0;
  let lastEventId: string | null = null;

  const clearTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const send = (transport: VoiceTransport) => {
    clearTimer();
    pending = null;

    const eventId = `${RESPONSE_GATE_EVENT_PREFIX}${++seq}`;

    // Mark active on send: `response.created` arrives later, and a second request in that gap
    // would otherwise collide.
    active = true;
    lastEventId = eventId;
    const sent = transport.send({ type: "response.create", event_id: eventId });

    // Nothing reached the server, so nothing will report back.
    if (!sent) {
      active = false;
      lastEventId = null;
    }

    return sent;
  };
  const flushIfCurrent = () => {
    const transport = pending;

    if (!transport || speaking) return false;
    if (transport === opts.current()) return send(transport);
    pending = null;

    return false;
  };
  const armTimer = () => {
    clearTimer();
    timer = setTimeout(() => {
      timer = null;
      flushIfCurrent();
    }, fallbackMs);
  };
  const defer = (transport: VoiceTransport) => {
    pending = transport;
    if (!timer) armTimer();
  };

  return {
    request(transport) {
      if (transport !== opts.current()) return false;
      if (!active && !speaking) return send(transport);
      defer(transport);

      return true;
    },
    started() {
      active = true;
      if (pending) armTimer();
    },
    finished() {
      active = false;

      return flushIfCurrent();
    },
    rejected() {
      active = true;
      const transport = opts.current();

      if (transport) defer(pending ?? transport);
    },
    failed(clientEventId) {
      if (!clientEventId || clientEventId !== lastEventId) return false;
      active = false;
      lastEventId = null;
      flushIfCurrent();

      return true;
    },
    speechStarted() {
      speaking = true;
    },
    speechStopped(autoResponse) {
      speaking = false;
      if (autoResponse) {
        clearTimer();
        pending = null;

        return;
      }
      // The persona decides on this turn first; its request takes the queued one along. The
      // fresh wait still speaks a result the user asked for if the persona holds.
      if (pending) armTimer();
    },
    cancelPending() {
      clearTimer();
      pending = null;
    },
    reset() {
      clearTimer();
      active = false;
      speaking = false;
      pending = null;
      lastEventId = null;
    },
  };
}
