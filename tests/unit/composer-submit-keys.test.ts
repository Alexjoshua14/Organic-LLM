import { afterEach, describe, expect, mock, spyOn, test } from "bun:test";
import { cleanup, renderHook } from "@testing-library/react";

import { ensureDom } from "../helpers/render";

import {
  SUBMIT_SEQUENCE_TIMEOUT_MS,
  useSubmitKeys,
} from "@/components/chat/core-input/editor/submit-keys";
import { resolveSubmitBinding, type SubmitKeyEvent } from "@/lib/core-input/submit-binding";

ensureDom();

const ctrl = (key: string, extra: Partial<SubmitKeyEvent> = {}): SubmitKeyEvent => ({
  key,
  code: `Key${key.toUpperCase()}`,
  ctrlKey: true,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...extra,
});

const step = (letter: string) => ({
  code: `Key${letter.toUpperCase()}`,
  key: letter,
  ctrl: true,
  alt: false,
  shift: false,
  meta: false,
});

// Stable across renders, as `useSubmitBinding` keeps it: a new binding resets the sequence.
const sequence = resolveSubmitBinding({ kind: "custom", steps: [step("x"), step("s")] });
const shiftEnter = resolveSubmitBinding(undefined);

describe("useSubmitKeys", () => {
  let restoreNow: (() => void) | null = null;

  /** Pins `Date.now`, which the hook reads for each key. */
  function clock(start: number) {
    const now = spyOn(Date, "now").mockReturnValue(start);

    restoreNow = () => now.mockRestore();

    return (at: number) => now.mockReturnValue(at);
  }

  afterEach(() => {
    restoreNow?.();
    restoreNow = null;
    cleanup();
  });

  test("the timeout stays within the documented range", () => {
    expect(SUBMIT_SEQUENCE_TIMEOUT_MS).toBeGreaterThanOrEqual(1000);
    expect(SUBMIT_SEQUENCE_TIMEOUT_MS).toBeLessThanOrEqual(2000);
  });

  test("holds the first step, reports it pending, then sends on the second", () => {
    const setNow = clock(10_000);
    const onPending = mock((_pending: boolean) => {});
    const { result } = renderHook(() => useSubmitKeys(sequence, onPending));

    expect(result.current.handle(ctrl("x"))).toBe("hold");
    expect(onPending).toHaveBeenLastCalledWith(true);
    setNow(10_000 + SUBMIT_SEQUENCE_TIMEOUT_MS - 1);
    expect(result.current.handle(ctrl("s"))).toBe("submit");
    expect(onPending).toHaveBeenLastCalledWith(false);
  });

  test("the second step after the timeout no longer sends", () => {
    const setNow = clock(10_000);
    const { result } = renderHook(() => useSubmitKeys(sequence));

    expect(result.current.handle(ctrl("x"))).toBe("hold");
    setNow(10_000 + SUBMIT_SEQUENCE_TIMEOUT_MS + 1);
    expect(result.current.handle(ctrl("s"))).toBe("pass");
  });

  test("leaving the draft (cancel) drops a pending sequence", () => {
    clock(10_000);
    const onPending = mock((_pending: boolean) => {});
    const { result } = renderHook(() => useSubmitKeys(sequence, onPending));

    result.current.handle(ctrl("x"));
    result.current.cancel();
    expect(onPending).toHaveBeenLastCalledWith(false);
    expect(result.current.handle(ctrl("s"))).toBe("pass");
  });

  test("never acts during IME composition", () => {
    clock(10_000);
    const { result } = renderHook(() => useSubmitKeys(shiftEnter));
    const enter = { ...ctrl("Enter"), code: "Enter", ctrlKey: false, shiftKey: true };

    expect(result.current.handle({ ...enter, isComposing: true })).toBe("pass");
    expect(result.current.handle({ ...enter, keyCode: 229 })).toBe("pass");
    expect(result.current.handle(enter)).toBe("submit");
  });

  test("without a binding every key passes", () => {
    const { result } = renderHook(() => useSubmitKeys(undefined));

    expect(result.current.handle(ctrl("x"))).toBe("pass");
  });
});
