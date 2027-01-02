import { expect, mock, test } from "bun:test";

import { announceMemoryChange, subscribeMemoryChange } from "@/components/memory/memory-change";

test("memory invalidation carries no personal data and the final subscription closes the channel", () => {
  const original = Object.getOwnPropertyDescriptor(window, "BroadcastChannel");
  const send = mock((_message: unknown) => {});
  const close = mock(() => {});
  const first = mock(() => {});
  const second = mock(() => {});
  let shared: LocalChannel | undefined;
  class LocalChannel {
    onmessage: (() => void) | undefined;
    postMessage = send;
    close = close;
    constructor(public name: string) {
      shared = this;
    }
  }
  Object.defineProperty(window, "BroadcastChannel", { configurable: true, value: LocalChannel });

  const unsubscribeFirst = subscribeMemoryChange(first);
  const unsubscribeSecond = subscribeMemoryChange(second);
  try {
    expect(shared?.name).toBe("organic:memory-changed");
    announceMemoryChange();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(send.mock.calls).toEqual([["invalidate"]]);
    shared?.onmessage?.();
    expect(first).toHaveBeenCalledTimes(2);
    expect(second).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenCalledTimes(1);

    window.dispatchEvent(new window.PageTransitionEvent("pageshow", { persisted: true }));
    expect(first).toHaveBeenCalledTimes(3);
    expect(close).not.toHaveBeenCalled();
  } finally {
    unsubscribeFirst();
    unsubscribeSecond();
    if (original) Object.defineProperty(window, "BroadcastChannel", original);
    else Reflect.deleteProperty(window, "BroadcastChannel");
  }
  expect(close).toHaveBeenCalledTimes(1);
});

test("a closing tab cannot turn a confirmed server change into a failed action", () => {
  const original = Object.getOwnPropertyDescriptor(window, "BroadcastChannel");
  const local = mock(() => {});
  class ClosingChannel {
    postMessage() {
      throw new Error("Channel closed");
    }
    close() {}
  }
  Object.defineProperty(window, "BroadcastChannel", { configurable: true, value: ClosingChannel });
  const unsubscribe = subscribeMemoryChange(local);
  try {
    expect(() => announceMemoryChange()).not.toThrow();
    expect(local).toHaveBeenCalledTimes(1);
  } finally {
    unsubscribe();
    if (original) Object.defineProperty(window, "BroadcastChannel", original);
    else Reflect.deleteProperty(window, "BroadcastChannel");
  }
});
