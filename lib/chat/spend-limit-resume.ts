import type { SpendLimitNotice } from "./spend-limit-client";

/** One refused send the strip may retry, captured before the stream runs. */
export type SpendPendingTurn = {
  threadId: string;
  text: string;
  files?: unknown;
  /**
   * Plain user text on this thread. False for gen-ui choices, tool approvals, declined
   * actions, and anything else that would replay a side effect.
   */
  resumable: boolean;
};

export type SpendLimitState = {
  notice: SpendLimitNotice | null;
  pending: SpendPendingTurn | null;
  executedBeforeRefusal: boolean;
  cancelled: boolean;
  autoAttempted: boolean;
  retrying: boolean;
  composerText: string | null;
  threadId: string;
};

export type SpendLimitEvent =
  | { type: "thread"; threadId: string }
  | { type: "send"; threadId: string }
  | { type: "composer"; text: string }
  | {
      type: "refuse";
      notice: SpendLimitNotice;
      pending: SpendPendingTurn | null;
      executed: boolean;
      threadId: string;
    }
  | { type: "wait-for-me" }
  | { type: "begin-retry" }
  | { type: "retry-failed"; notice: SpendLimitNotice }
  | { type: "retry-succeeded" };

export const initialSpendLimitState = (threadId = ""): SpendLimitState => ({
  notice: null,
  pending: null,
  executedBeforeRefusal: false,
  cancelled: false,
  autoAttempted: false,
  retrying: false,
  composerText: null,
  threadId,
});

function clearNotice(threadId: string): SpendLimitState {
  return initialSpendLimitState(threadId);
}

export function composerMatchesPending(
  composerText: string | null,
  pending: SpendPendingTurn | null
): boolean {
  if (!pending) return false;
  if (composerText == null) return true;
  const draft = composerText.trim();

  return draft === pending.text.trim();
}

export function reduceSpendLimit(state: SpendLimitState, event: SpendLimitEvent): SpendLimitState {
  switch (event.type) {
    case "thread":
      if (event.threadId === state.threadId) return state;

      return clearNotice(event.threadId);
    case "send":
      return state.retrying && state.threadId === event.threadId
        ? state
        : clearNotice(event.threadId);
    case "composer":
      if (state.composerText === event.text) return state;

      return {
        ...state,
        composerText: event.text,
        // Editing or deleting the restored draft cancels this timer for good.
        cancelled:
          state.cancelled ||
          Boolean(
            state.notice && !state.retrying && !composerMatchesPending(event.text, state.pending)
          ),
      };
    case "refuse":
      if (state.threadId !== event.threadId) return state;
      if (state.retrying) {
        return {
          ...state,
          notice: event.notice,
          executedBeforeRefusal: event.executed,
          retrying: false,
          autoAttempted: true,
        };
      }

      return {
        notice: event.notice,
        pending: event.pending,
        executedBeforeRefusal: event.executed,
        cancelled: false,
        autoAttempted: false,
        retrying: false,
        composerText: state.composerText || event.pending?.text || null,
        threadId: event.threadId,
      };
    case "wait-for-me":
      if (!state.notice) return state;

      return { ...state, cancelled: true };
    case "begin-retry":
      if (!state.notice || state.retrying) return state;

      return { ...state, retrying: true, autoAttempted: true };
    case "retry-failed":
      return {
        ...state,
        notice: event.notice,
        retrying: false,
        autoAttempted: true,
      };
    case "retry-succeeded":
      return clearNotice(state.threadId);
    default:
      return state;
  }
}

export type SpendLimitView = {
  visible: boolean;
  title: string;
  resumeLine: string | null;
  showWaitForMe: boolean;
  showTryNow: boolean;
  retrying: boolean;
  canAutoResume: boolean;
  delayMs: number | null;
  pending: SpendPendingTurn | null;
};

const MAX_TIMEOUT_MS = 2_147_483_647;

export function viewSpendLimit(
  state: SpendLimitState,
  opts: {
    nowMs: number;
    autoResume: boolean;
    threadId: string;
    surfaceIdle: boolean;
    resumeLine: string | null;
  }
): SpendLimitView {
  const notice = state.notice;
  const visible = Boolean(notice) && state.threadId === opts.threadId;
  const pendingOnThread =
    state.pending != null && state.pending.threadId === opts.threadId && state.pending.resumable;
  const unchanged = composerMatchesPending(state.composerText, state.pending);
  const timedResume = notice?.resumeAtMs != null && Number.isFinite(notice.resumeAtMs);
  const canTryNow =
    visible &&
    pendingOnThread &&
    notice?.safeToResume === true &&
    unchanged &&
    !state.executedBeforeRefusal &&
    !state.retrying &&
    opts.surfaceIdle;
  const canAutoResume =
    canTryNow && opts.autoResume && !state.cancelled && !state.autoAttempted && timedResume;
  const delayMs =
    canAutoResume && notice?.resumeAtMs != null
      ? Math.min(MAX_TIMEOUT_MS, Math.max(0, notice.resumeAtMs - opts.nowMs))
      : null;

  return {
    visible,
    title: notice?.title ?? "",
    resumeLine: notice ? opts.resumeLine : null,
    showWaitForMe: canAutoResume,
    showTryNow: canTryNow,
    retrying: state.retrying,
    canAutoResume,
    delayMs,
    pending: canTryNow ? state.pending : null,
  };
}

export function sendArgToPending(message: unknown, threadId: string): SpendPendingTurn | null {
  if (!message || typeof message !== "object") return null;
  const record = message as {
    text?: unknown;
    files?: unknown;
    metadata?: { genUiChoice?: unknown };
  };
  const text = typeof record.text === "string" ? record.text : "";

  if (!text.trim()) return null;

  return {
    threadId,
    text,
    files: record.files,
    // A media upload can start its own work, such as a persona photo analysis.
    resumable:
      record.metadata == null &&
      (record.files == null || (Array.isArray(record.files) && record.files.length === 0)),
  };
}
