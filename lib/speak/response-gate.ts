import type { VoiceTransport } from "@/lib/speak/transport/voice-transport";

/**
 * How long a deferred `response.create` waits for the active response to finish before it is
 * sent anyway. Long enough for a spoken reply to finish generating (generation runs well ahead of
 * playback); short enough that a lost `response.done` never leaves the voice silent.
 */
export const RESPONSE_GATE_FALLBACK_MS = 8_000;

/** The Realtime error code for a `response.create` sent while a response is still in progress. */
export const ACTIVE_RESPONSE_ERROR_CODE = "conversation_already_has_active_response";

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
  /** A response started (`response.created` or its first audio). */
  started(): void;
  /** A response ended (`response.done`, cancelled ones included). Sends a deferred request. */
  finished(): void;
  /** The server refused a create because a response was active: queue it again. */
  rejected(): void;
  /** Teardown or reconnect: drop any deferred request so it never reaches another session. */
  reset(): void;
};

/**
 * One owner for every `response.create` a voice call sends. The Realtime API allows one response
 * at a time, so a tool result that lands while the model is still answering (a fast tool, or the
 * user speaking during a slow one) is deferred, and several results share one create.
 */
export function createResponseGate(opts: {
  /** The live transport; a deferred request bound to any other transport is dropped. */
  current: () => VoiceTransport | null;
  fallbackMs?: number;
}): ResponseGate {
  const fallbackMs = opts.fallbackMs ?? RESPONSE_GATE_FALLBACK_MS;
  let active = false;
  let pending: VoiceTransport | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  const send = (transport: VoiceTransport) => {
    clearTimer();
    pending = null;
    // Mark active on send: `response.created` arrives later, and a second request in that gap
    // would otherwise collide.
    active = true;

    return transport.send({ type: "response.create" });
  };
  const flushIfCurrent = () => {
    const transport = pending;

    if (!transport) return;
    if (transport === opts.current()) send(transport);
    else pending = null;
  };
  const defer = (transport: VoiceTransport) => {
    pending = transport;
    if (timer) return;
    timer = setTimeout(() => {
      timer = null;
      flushIfCurrent();
    }, fallbackMs);
  };

  return {
    request(transport) {
      if (transport !== opts.current()) return false;
      if (!active) return send(transport);
      defer(transport);

      return true;
    },
    started() {
      active = true;
    },
    finished() {
      active = false;
      flushIfCurrent();
    },
    rejected() {
      active = true;
      const transport = opts.current();

      if (transport) defer(pending ?? transport);
    },
    reset() {
      clearTimer();
      active = false;
      pending = null;
    },
  };
}
