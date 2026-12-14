import { afterEach, beforeEach, describe, expect, jest, mock, test } from "bun:test";
import { act, cleanup, renderHook } from "@testing-library/react";

import { ensureDom } from "../helpers/render";
import { useSpendLimitStrip } from "@/hooks/use-spend-limit-strip";
import { defaultUserSettings } from "@/lib/schemas/userSettings";
import * as userSettings from "@/lib/user-settings";
import { mockModulePreservingReal } from "../helpers/module-mock";

ensureDom();

const spendError = (resumeAt: string) =>
  new Error(
    JSON.stringify({
      error: "Usage limit reached",
      status: 429,
      code: "spend_limit",
      scope: "bucket",
      safeToResume: true,
      resumeAt,
    })
  );

describe("useSpendLimitStrip", () => {
  let restoreSettings: () => void;
  let autoResume = false;
  const sendMessage = mock(async () => {});
  const onClearComposer = mock(() => {});

  beforeEach(() => {
    jest.useFakeTimers();
    autoResume = false;
    sendMessage.mockClear();
    onClearComposer.mockClear();
    restoreSettings = mockModulePreservingReal("@/lib/user-settings", userSettings, {
      getSettings: () => ({ ...defaultUserSettings(), autoResumeSpendLimits: autoResume }),
    });
  });

  afterEach(() => {
    cleanup();
    restoreSettings();
    jest.useRealTimers();
  });

  function hook(threadId = "t1", status = "ready") {
    return renderHook(
      (props: { threadId: string; status: string }) =>
        useSpendLimitStrip({
          threadId: props.threadId,
          surfaceIdle: true,
          status: props.status,
          sendMessage,
          onClearComposer,
        }),
      { initialProps: { threadId, status } }
    );
  }

  test("Try now sends the pending turn once", async () => {
    const resumeAt = new Date(Date.now() + 60_000).toISOString();
    const { result } = hook();

    await act(async () => {
      result.current.captureSend({ text: "hello" });
      result.current.refuseFromError(spendError(resumeAt));
    });
    expect(result.current.view.showTryNow).toBe(true);

    await act(async () => {
      result.current.tryNow();
      result.current.tryNow();
    });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(sendMessage.mock.calls[0]?.[0]).toEqual({ text: "hello", files: undefined });
    expect(onClearComposer).not.toHaveBeenCalled();
  });

  test("Wait for me cancels a scheduled auto-resume", async () => {
    autoResume = true;
    const resumeAt = new Date(Date.now() + 5_000).toISOString();
    const { result } = hook();

    await act(async () => {
      result.current.captureSend({ text: "hello" });
      result.current.refuseFromError(spendError(resumeAt));
    });
    expect(result.current.view.canAutoResume).toBe(true);

    await act(async () => {
      result.current.waitForMe();
    });
    await act(async () => {
      jest.advanceTimersByTime(6_000);
    });

    expect(sendMessage).not.toHaveBeenCalled();
    expect(result.current.view.showWaitForMe).toBe(false);
    expect(result.current.view.showTryNow).toBe(true);
  });

  test("changing thread clears the strip and cancels auto-resume", async () => {
    autoResume = true;
    const resumeAt = new Date(Date.now() + 5_000).toISOString();
    const { result, rerender } = hook("t1");

    await act(async () => {
      result.current.captureSend({ text: "hello" });
      result.current.refuseFromError(spendError(resumeAt));
    });

    await act(async () => {
      rerender({ threadId: "t2", status: "ready" });
    });
    await act(async () => {
      jest.advanceTimersByTime(6_000);
    });

    expect(result.current.view.visible).toBe(false);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  test("a provider stop before React paints the first delta does not replay work", async () => {
    autoResume = true;
    const { result } = hook();

    await act(async () => {
      result.current.captureSend({ text: "hello" });
      result.current.refuseFromError(
        new Error(
          JSON.stringify({
            code: "spend_limit",
            status: 429,
            resumeAt: new Date(Date.now() + 4_000).toISOString(),
          })
        )
      );
    });
    await act(async () => {
      jest.advanceTimersByTime(6_000);
    });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(result.current.view.showTryNow).toBe(false);
  });

  test("auto-resume fires once at resumeAt when the setting is on", async () => {
    autoResume = true;
    const resumeAt = new Date(Date.now() + 4_000).toISOString();
    const { result } = hook();

    await act(async () => {
      result.current.captureSend({ text: "hello" });
      result.current.refuseFromError(spendError(resumeAt));
    });

    await act(async () => {
      jest.advanceTimersByTime(3_000);
    });
    expect(sendMessage).not.toHaveBeenCalled();

    await act(async () => {
      jest.advanceTimersByTime(2_000);
    });
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });
});
