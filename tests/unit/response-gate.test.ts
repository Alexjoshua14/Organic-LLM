import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";

import type { VoiceTransport } from "@/lib/speak/transport/voice-transport";
import {
  ACTIVE_RESPONSE_ERROR_CODE,
  createResponseGate,
  RESPONSE_GATE_FALLBACK_MS,
  TOOL_CALL_FAILED_RESULT,
} from "@/lib/speak/response-gate";

function fakeTransport(label = "a"): VoiceTransport & { sent: Array<Record<string, unknown>> } {
  const sent: Array<Record<string, unknown>> = [];

  return {
    kind: "webrtc",
    localStream: null,
    remoteStream: null,
    sent,
    async connect() {},
    send(event) {
      sent.push(event);

      return true;
    },
    close() {},
    toString: () => label,
  };
}

function creates(transport: { sent: Array<Record<string, unknown>> }) {
  return transport.sent.filter((e) => e.type === "response.create");
}

beforeEach(() => {
  jest.useFakeTimers();
});

afterEach(() => {
  jest.useRealTimers();
});

describe("createResponseGate", () => {
  test("sends immediately when nothing is active", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport });

    expect(gate.request(transport)).toBe(true);
    expect(creates(transport)).toHaveLength(1);
  });

  test("defers while a response is active, then sends once it finishes", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport });

    gate.request(transport);
    expect(creates(transport)).toHaveLength(1);

    gate.request(transport);
    expect(creates(transport)).toHaveLength(1);

    gate.finished();
    expect(creates(transport)).toHaveLength(2);
  });

  test("several deferred results share one create", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport });

    gate.request(transport);
    gate.request(transport);
    gate.request(transport);
    expect(creates(transport)).toHaveLength(1);

    gate.finished();
    expect(creates(transport)).toHaveLength(2);
  });

  test("fallback timeout sends when finished never arrives", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport, fallbackMs: 100 });

    gate.request(transport);
    gate.request(transport);
    expect(creates(transport)).toHaveLength(1);

    jest.advanceTimersByTime(99);
    expect(creates(transport)).toHaveLength(1);

    jest.advanceTimersByTime(1);
    expect(creates(transport)).toHaveLength(2);
  });

  test("reset drops a pending create so teardown never speaks on a new session", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport, fallbackMs: 100 });

    gate.request(transport);
    gate.request(transport);
    gate.reset();
    jest.advanceTimersByTime(1_000);

    expect(creates(transport)).toHaveLength(1);
  });

  test("a deferred create bound to a stale transport is dropped", () => {
    const first = fakeTransport("first");
    const second = fakeTransport("second");
    let current: VoiceTransport | null = first;
    const gate = createResponseGate({ current: () => current });

    gate.request(first);
    gate.request(first);
    current = second;
    gate.finished();

    expect(creates(first)).toHaveLength(1);
    expect(creates(second)).toHaveLength(0);
  });

  test("rejected re-queues on the live transport", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport, fallbackMs: 50 });

    gate.request(transport);
    expect(creates(transport)).toHaveLength(1);

    gate.rejected();
    jest.advanceTimersByTime(50);
    expect(creates(transport)).toHaveLength(2);
  });

  test("started marks active so a later request defers", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport });

    gate.started();
    gate.request(transport);
    expect(creates(transport)).toHaveLength(0);

    gate.finished();
    expect(creates(transport)).toHaveLength(1);
  });
});

describe("response-gate constants", () => {
  test("fallback sits near eight seconds", () => {
    expect(RESPONSE_GATE_FALLBACK_MS).toBe(8_000);
  });

  test("active-response error code matches the Realtime collision", () => {
    expect(ACTIVE_RESPONSE_ERROR_CODE).toBe("conversation_already_has_active_response");
  });

  test("failed tool result tells the model not to retry on its own", () => {
    expect(TOOL_CALL_FAILED_RESULT).toEqual({
      ok: false,
      error: "The request may not have finished. Don't retry unless the user asks.",
    });
  });
});
