import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";

import {
  HISTORY_CHECK_PAUSE_MS,
  useHistoryCheck,
} from "@/app/sandbox/experiments/send-readiness/_lib/use-history-check";
import { ensureDom } from "../helpers/render";

ensureDom();

const originalFetch = globalThis.fetch;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Pending = { resolve: () => void };

let pending: Pending[] = [];
let requests = 0;

function answer(costUsd: number) {
  return new Response(
    JSON.stringify({
      ok: true,
      costUsd,
      answers: [{ id: "history", options: [{ key: "true", probability: 0.9 }] }],
    })
  );
}

beforeEach(() => {
  pending = [];
  requests = 0;
  // Each request waits to be released, and ignores its abort signal like a response already read.
  globalThis.fetch = (() => {
    requests += 1;

    return new Promise<Response>((resolve) => {
      pending.push({ resolve: () => resolve(answer(0.5)) });
    });
  }) as unknown as typeof fetch;
});

afterEach(() => {
  // A hook left mounted keeps its pause timer and sends a request during the next test.
  cleanup();
  globalThis.fetch = originalFetch;
});

describe("useHistoryCheck reset", () => {
  test("clears calls, cost and the cached answer", async () => {
    const { result } = renderHook(() => useHistoryCheck("what did I say earlier", true));

    await act(async () => {
      await wait(HISTORY_CHECK_PAUSE_MS + 50);
      pending[0].resolve();
      await wait(0);
    });
    expect(result.current).toMatchObject({ calls: 1, costUsd: 0.5, probability: 0.9 });

    act(() => result.current.reset());
    expect(result.current).toMatchObject({ calls: 0, costUsd: 0, probability: null });
  });

  test("an answer that lands after the reset is dropped", async () => {
    const { result } = renderHook(() => useHistoryCheck("what did I say earlier", true));

    await act(async () => {
      await wait(HISTORY_CHECK_PAUSE_MS + 50);
    });
    expect(requests).toBe(1);

    act(() => result.current.reset());
    await act(async () => {
      pending[0].resolve();
      await wait(0);
    });
    expect(result.current).toMatchObject({ calls: 0, costUsd: 0, probability: null });
  });
});
