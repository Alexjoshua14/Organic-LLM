import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";

import type { VoiceTransport } from "@/lib/speak/transport/voice-transport";
import {
  ACTIVE_RESPONSE_ERROR_CODE,
  createResponseGate,
  RESPONSE_GATE_EVENT_PREFIX,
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

  test("audio still streaming restarts the fallback wait", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport, fallbackMs: 100 });

    gate.request(transport);
    gate.request(transport);
    jest.advanceTimersByTime(90);
    gate.started();
    jest.advanceTimersByTime(90);
    expect(creates(transport)).toHaveLength(1);

    jest.advanceTimersByTime(10);
    expect(creates(transport)).toHaveLength(2);
  });
});

describe("createResponseGate while the user speaks", () => {
  test("a barge-in's cancelled response does not flush a deferred create over the user", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport, fallbackMs: 100 });

    gate.started();
    gate.request(transport);
    gate.speechStarted();
    gate.finished();
    jest.advanceTimersByTime(1_000);

    expect(creates(transport)).toHaveLength(0);
  });

  test("with auto responses, the deferred create is dropped when the user stops", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport, fallbackMs: 100 });

    gate.started();
    gate.request(transport);
    gate.speechStarted();
    gate.finished();
    gate.speechStopped(true);
    jest.advanceTimersByTime(1_000);

    expect(creates(transport)).toHaveLength(0);
  });

  test("a request while the user speaks waits even when nothing is active", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport, fallbackMs: 100 });

    gate.speechStarted();
    expect(gate.request(transport)).toBe(true);
    expect(creates(transport)).toHaveLength(0);

    gate.speechStopped(true);
    jest.advanceTimersByTime(1_000);
    expect(creates(transport)).toHaveLength(0);
  });

  test("without auto responses, the deferred create waits for the persona, then the fallback", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport, fallbackMs: 100 });

    gate.speechStarted();
    gate.request(transport);
    jest.advanceTimersByTime(1_000);
    gate.speechStopped(false);
    expect(creates(transport)).toHaveLength(0);

    jest.advanceTimersByTime(100);
    expect(creates(transport)).toHaveLength(1);
  });

  test("the persona's own request takes the queued one along", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport, fallbackMs: 100 });

    gate.speechStarted();
    gate.request(transport);
    gate.speechStopped(false);
    gate.request(transport);
    jest.advanceTimersByTime(1_000);

    expect(creates(transport)).toHaveLength(1);
  });

  test("cancelPending drops a deferred create so a new utterance decides afresh", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport, fallbackMs: 100 });

    gate.started();
    gate.request(transport);
    gate.cancelPending();
    gate.finished();
    jest.advanceTimersByTime(1_000);

    expect(creates(transport)).toHaveLength(0);
  });
});

describe("createResponseGate when a create never lands", () => {
  test("a create the transport could not send leaves nothing active", () => {
    const transport = fakeTransport();
    let open = false;
    const send = transport.send.bind(transport);

    transport.send = (event) => (open ? send(event) : false);
    const gate = createResponseGate({ current: () => transport });

    expect(gate.request(transport)).toBe(false);
    open = true;
    expect(gate.request(transport)).toBe(true);
    expect(creates(transport)).toHaveLength(1);
  });

  test("a create the server refused for another reason lets the next one through", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport });

    gate.request(transport);
    const eventId = creates(transport)[0]!.event_id as string;

    expect(eventId.startsWith(RESPONSE_GATE_EVENT_PREFIX)).toBe(true);
    expect(gate.failed("someone_else")).toBe(false);
    expect(gate.failed(eventId)).toBe(true);

    gate.request(transport);
    expect(creates(transport)).toHaveLength(2);
  });

  test("an error about an older create leaves the live one active", () => {
    const transport = fakeTransport();
    const gate = createResponseGate({ current: () => transport });

    gate.request(transport);
    const first = creates(transport)[0]!.event_id as string;

    gate.finished();
    gate.request(transport);
    expect(gate.failed(first)).toBe(false);

    gate.request(transport);
    expect(creates(transport)).toHaveLength(2);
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
