"use client";

import { useCallback, useEffect, useReducer, useRef, useState } from "react";

import {
  formatResumeLine,
  parseSpendLimitNotice,
  type SpendLimitNotice,
} from "@/lib/chat/spend-limit-client";
import {
  initialSpendLimitState,
  reduceSpendLimit,
  sendArgToPending,
  viewSpendLimit,
  type SpendPendingTurn,
} from "@/lib/chat/spend-limit-resume";
import { getSettings } from "@/lib/user-settings";

const COUNTDOWN_TICK_MS = 30_000;

type SendFn = (message: { text: string; files?: unknown }) => unknown | Promise<unknown>;

export function useSpendLimitStrip(args: {
  threadId: string;
  surfaceIdle: boolean;
  status: string;
  sendMessage: SendFn;
  onClearComposer: () => void;
}) {
  const { threadId, surfaceIdle, status, sendMessage, onClearComposer } = args;
  const [state, dispatch] = useReducer(reduceSpendLimit, threadId, initialSpendLimitState);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [autoResume, setAutoResume] = useState(() => getSettings().autoResumeSpendLimits === true);
  const lastSendRef = useRef<SpendPendingTurn | null>(null);
  const sawStreamRef = useRef(false);
  const retryingRef = useRef(false);
  const retrySawSubmitRef = useRef(false);
  const stateRef = useRef(state);

  stateRef.current = state;
  retryingRef.current = state.retrying;

  useEffect(() => {
    lastSendRef.current = null;
    sawStreamRef.current = false;
    dispatch({ type: "thread", threadId });
  }, [threadId]);

  useEffect(() => {
    const sync = () => setAutoResume(getSettings().autoResumeSpendLimits === true);

    sync();
    window.addEventListener("organic-llm-settings", sync);

    return () => window.removeEventListener("organic-llm-settings", sync);
  }, []);

  useEffect(() => {
    if (status === "streaming") sawStreamRef.current = true;
  }, [status]);

  useEffect(() => {
    if (!state.retrying) {
      retrySawSubmitRef.current = false;

      return;
    }
    if (status === "submitted" || status === "streaming") retrySawSubmitRef.current = true;
    if (retrySawSubmitRef.current && status === "ready") {
      if (stateRef.current.composerText === stateRef.current.pending?.text) onClearComposer();
      dispatch({ type: "retry-succeeded" });
    }
  }, [state.retrying, status, onClearComposer]);

  const captureSend = useCallback(
    (message: unknown) => {
      dispatch({ type: "send", threadId });
      lastSendRef.current = sendArgToPending(message, threadId);
      sawStreamRef.current = false;
    },
    [threadId]
  );

  const noteComposerText = useCallback((text: string) => {
    if (stateRef.current.notice) dispatch({ type: "composer", text });
  }, []);

  const refuseFromError = useCallback(
    (error: unknown): SpendLimitNotice | null => {
      const notice = parseSpendLimitNotice(error);

      if (!notice) {
        dispatch({ type: "retry-succeeded" });

        return null;
      }
      setNowMs(Date.now());
      dispatch({
        type: "refuse",
        notice,
        pending: lastSendRef.current,
        executed: notice.safeToResume !== true || sawStreamRef.current,
        threadId,
      });

      return notice;
    },
    [threadId]
  );

  const waitForMe = useCallback(() => {
    dispatch({ type: "wait-for-me" });
  }, []);

  const view = viewSpendLimit(state, {
    nowMs,
    autoResume,
    threadId,
    surfaceIdle: surfaceIdle && status !== "submitted" && status !== "streaming",
    resumeLine: null,
  });

  view.resumeLine = state.notice ? formatResumeLine(state.notice, nowMs, view.canAutoResume) : null;
  const canSend = useRef(false);

  canSend.current = view.showTryNow;

  const tryNow = useCallback(() => {
    const current = stateRef.current;
    const pending = current.pending;

    if (!canSend.current || !pending?.resumable || current.retrying || retryingRef.current) return;
    if (pending.threadId !== threadId || current.executedBeforeRefusal) return;
    retryingRef.current = true;
    dispatch({ type: "begin-retry" });
    void Promise.resolve(
      sendMessage({
        text: pending.text,
        files: pending.files,
      })
    ).catch(() => {
      // Keep the draft on network errors. SDK errors arrive through refuseFromError.
      dispatch({ type: "retry-succeeded" });
    });
  }, [sendMessage, threadId]);

  useEffect(() => {
    if (!view.visible) return;
    const id = window.setInterval(() => setNowMs(Date.now()), COUNTDOWN_TICK_MS);

    return () => window.clearInterval(id);
  }, [view.visible]);

  const resumeAt = view.canAutoResume ? state.notice?.resumeAtMs : null;

  useEffect(() => {
    if (resumeAt == null) return;
    const id = window.setTimeout(
      () => {
        if (retryingRef.current) return;
        tryNow();
      },
      Math.max(0, resumeAt - Date.now())
    );

    return () => window.clearTimeout(id);
  }, [resumeAt, tryNow]);

  return {
    view,
    captureSend,
    noteComposerText,
    refuseFromError,
    waitForMe,
    tryNow,
  };
}
