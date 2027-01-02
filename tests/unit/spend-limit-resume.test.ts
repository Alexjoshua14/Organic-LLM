import { describe, expect, test } from "bun:test";

import type { SpendLimitNotice } from "@/lib/chat/spend-limit-client";
import {
  initialSpendLimitState,
  reduceSpendLimit,
  sendArgToPending,
  viewSpendLimit,
  type SpendLimitState,
  type SpendPendingTurn,
} from "@/lib/chat/spend-limit-resume";

const notice = (resumeAtMs: number | null = 1_000): SpendLimitNotice => ({
  code: "spend_limit",
  title: "Usage limit reached",
  safeToResume: true,
  resumeAtMs,
  scope: "bucket",
});

const pending = (threadId = "t1"): SpendPendingTurn => ({
  threadId,
  text: "hello",
  resumable: true,
});

function refused(overrides: Partial<SpendLimitState> = {}): SpendLimitState {
  return {
    ...initialSpendLimitState("t1"),
    notice: notice(),
    pending: pending(),
    composerText: "hello",
    ...overrides,
  };
}

const viewOpts = (
  state: SpendLimitState,
  extra: Partial<Parameters<typeof viewSpendLimit>[1]> = {}
) =>
  viewSpendLimit(state, {
    nowMs: 0,
    autoResume: true,
    threadId: "t1",
    surfaceIdle: true,
    resumeLine: "in 1m · Resumes at 12:00 AM",
    ...extra,
  });

describe("reduceSpendLimit", () => {
  test("Wait for me cancels auto without dropping Try now", () => {
    const next = reduceSpendLimit(refused(), { type: "wait-for-me" });
    const view = viewOpts(next);

    expect(next.cancelled).toBe(true);
    expect(view.showWaitForMe).toBe(false);
    expect(view.showTryNow).toBe(true);
    expect(view.canAutoResume).toBe(false);
  });

  test("a thread change clears the strip", () => {
    const next = reduceSpendLimit(refused(), { type: "thread", threadId: "t2" });

    expect(next.notice).toBeNull();
    expect(next.pending).toBeNull();
    expect(viewOpts(next, { threadId: "t2" }).visible).toBe(false);
  });

  test("double begin-retry is a no-op", () => {
    const once = reduceSpendLimit(refused(), { type: "begin-retry" });
    const twice = reduceSpendLimit(once, { type: "begin-retry" });

    expect(once.retrying).toBe(true);
    expect(twice).toEqual(once);
  });

  test("a refusal while retrying does not arm auto again", () => {
    const retrying = reduceSpendLimit(refused(), { type: "begin-retry" });
    const next = reduceSpendLimit(retrying, {
      type: "refuse",
      notice: notice(5_000),
      pending: pending(),
      executed: false,
      threadId: "t1",
    });
    const view = viewOpts(next, { nowMs: 0 });

    expect(next.autoAttempted).toBe(true);
    expect(next.retrying).toBe(false);
    expect(view.canAutoResume).toBe(false);
    expect(view.showTryNow).toBe(true);
  });

  test("editing the composer away from the pending turn blocks retry", () => {
    const next = reduceSpendLimit(refused(), { type: "composer", text: "a new draft" });
    const view = viewOpts(next);

    expect(view.showTryNow).toBe(false);
    expect(view.canAutoResume).toBe(false);
    expect(view.visible).toBe(true);
  });

  test("a new submission or an edited draft cannot auto-replay the old turn", () => {
    const deleted = reduceSpendLimit(refused(), { type: "composer", text: "" });
    const restored = reduceSpendLimit(deleted, { type: "composer", text: "hello" });

    expect(viewOpts(deleted).showTryNow).toBe(false);
    expect(viewOpts(restored).canAutoResume).toBe(false);
    expect(reduceSpendLimit(refused(), { type: "send", threadId: "t1" }).notice).toBeNull();
  });

  test("only explicit pre-execution refusals can rearm a turn", () => {
    const streamed = refused({ notice: { ...notice(), safeToResume: undefined } });

    expect(viewOpts(streamed)).toMatchObject({
      showTryNow: false,
      canAutoResume: false,
      showWaitForMe: false,
    });
    expect(sendArgToPending({ text: "hello", files: [{ type: "file" }] }, "t1")?.resumable).toBe(
      false
    );
    expect(
      sendArgToPending({ text: "approve", metadata: { approval: true } }, "t1")?.resumable
    ).toBe(false);
  });

  test("a turn that already streamed cannot retry", () => {
    const view = viewOpts(refused({ executedBeforeRefusal: true }));

    expect(view.showTryNow).toBe(false);
    expect(view.canAutoResume).toBe(false);
  });
});

describe("sendArgToPending", () => {
  test("plain text is resumable; a gen-ui choice is not", () => {
    expect(sendArgToPending({ text: "hello" }, "t1")?.resumable).toBe(true);
    expect(
      sendArgToPending({ text: "yes", metadata: { genUiChoice: { id: "a" } } }, "t1")?.resumable
    ).toBe(false);
  });
});

describe("viewSpendLimit defaults", () => {
  test("manual mode hides Wait for me and does not auto-resume", () => {
    const view = viewOpts(refused(), { autoResume: false });

    expect(view.showWaitForMe).toBe(false);
    expect(view.showTryNow).toBe(true);
    expect(view.canAutoResume).toBe(false);
  });

  test("unavailable notices without resumeAt cannot auto-resume", () => {
    const view = viewOpts(
      refused({
        notice: {
          code: "spend_unavailable",
          safeToResume: true,
          title: "Usage limits can't be checked right now",
          resumeAtMs: null,
        },
      })
    );

    expect(view.showWaitForMe).toBe(false);
    expect(view.canAutoResume).toBe(false);
    expect(view.showTryNow).toBe(true);
  });
});
