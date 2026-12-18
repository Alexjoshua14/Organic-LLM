import { AMBIENT_EVENT_PREFIX } from "./ambient-item";
import type { VoiceTransport } from "./transport/voice-transport";

export type VoiceStopReason = "stop" | "idle pause" | "connection loss";

type Call = {
  transport: VoiceTransport;
  /** An opaque, owner-scoped thread or Stage key. Never sent to the model. */
  key: string | null;
  startedAt: number;
  resumed: boolean;
  reconnected: boolean;
  lastTurnAt?: number;
};

type Stop = { key: string; at: number; reason: VoiceStopReason };

function duration(ms: number) {
  const seconds = Math.floor(ms / 1_000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);

  if (hours >= 24) return `${Math.floor(hours / 24)}d ${hours % 24}h`;
  if (hours) return `${hours}h ${minutes % 60}m`;
  if (minutes) return `${minutes}m ${seconds % 60}s`;

  return `${seconds}s`;
}

function onConnect(call: Call, stop: Stop | null, now: number) {
  if (call.reconnected) return "Reconnected to the same call.";
  if (stop && stop.key === call.key && stop.at <= now) {
    return `Resumed ${duration(now - stop.at)} after ${stop.reason}.`;
  }
  // A saved turn is evidence of activity, never an exact hang-up time.
  if (call.lastTurnAt && call.lastTurnAt > 0 && call.lastTurnAt <= now) {
    return `Resumed. Last saved turn ${duration(now - call.lastTurnAt)} ago.`;
  }

  return call.resumed ? "Resumed." : "Started.";
}

/**
 * The browser has the user's local clock. Append one small, silent item when the channel
 * opens and then only on interaction in a new minute. No timers, history rewrites or
 * session.update calls. The stop marker lives only in this provider, across a reconnect.
 */
export function createVoiceTime() {
  let call: Call | null = null;
  let stop: Stop | null = null;
  let suspended: { at: number; reason: "background" | "mute" } | null = null;
  let resume = "";
  let lastStamp = "";
  let sequence = 0;

  function cue() {
    if (!call || suspended) return;
    const now = Date.now();
    const date = new Date(now);
    const local = new Date(now - date.getTimezoneOffset() * 60_000);
    const stamp = local.toISOString().slice(0, 16).replace("T", " ");

    if (stamp === lastStamp && !resume) return;
    const elapsed = duration(Math.max(0, now - call.startedAt));
    const intro = lastStamp
      ? ""
      : ` ${onConnect(call, stop, now)} Silent context. Use the latest time only when relevant.`;
    const text = `[Time] Local ${stamp}, call +${elapsed}.${intro}${resume}`;

    try {
      const sent = call.transport.send({
        type: "conversation.item.create",
        event_id: `${AMBIENT_EVENT_PREFIX}time_${++sequence}`,
        item: { type: "message", role: "system", content: [{ type: "input_text", text }] },
      });

      if (sent) {
        lastStamp = stamp;
        resume = "";
      }
    } catch {
      // A data channel closing during send should never block a turn. Try on the next input.
    }
  }

  return {
    connect(next: Call) {
      call = next;
      suspended = null;
      resume = "";
      lastStamp = "";
      if (next.key !== stop?.key) stop = null;
    },
    stop(reason: VoiceStopReason) {
      // A failed mint or handshake must not shorten an earlier pause.
      if (call) stop = call.key ? { key: call.key, at: Date.now(), reason } : null;
      call = null;
    },
    clear() {
      call = null;
      stop = null;
      suspended = null;
    },
    /** The audio path can pause without disconnecting the transport. */
    suspend(reason: "background" | "mute") {
      if (call) suspended ??= { at: Date.now(), reason };
    },
    resume() {
      if (!call || !suspended) return;
      const { at, reason } = suspended;

      suspended = null;
      resume = ` Mic resumed after ${duration(Math.max(0, Date.now() - at))} (${reason}).`;
      cue();
    },
    cue,
  };
}
