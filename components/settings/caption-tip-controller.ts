import {
  CAPTION_CLOSE_GRACE_MS,
  CAPTION_HANDOFF_MS,
  CAPTION_HANDOFF_WINDOW_MS,
  CAPTION_INTENTIONAL_HOVER_MS,
} from "./caption-tip-timing";

export type CaptionTipClock = {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
};

const defaultClock: CaptionTipClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
};

export type CaptionTipReason = "hover" | "focus" | "pin";

export type CaptionTipSnapshot = {
  activeId: string | null;
  reason: CaptionTipReason | null;
};

type Listener = () => void;

/**
 * One open caption at a time (including during close/exit). Hover waits for an
 * intentional pause; sibling moves use a short warm handoff.
 */
const EMPTY_SNAPSHOT: CaptionTipSnapshot = { activeId: null, reason: null };

export function createCaptionTipController(clock: CaptionTipClock = defaultClock) {
  let activeId: string | null = null;
  let reason: CaptionTipReason | null = null;
  let cachedSnapshot: CaptionTipSnapshot = EMPTY_SNAPSHOT;
  let openTimer: ReturnType<typeof setTimeout> | null = null;
  let closeTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingOpenId: string | null = null;
  let lastClosedId: string | null = null;
  let lastClosedAt = 0;
  const listeners = new Set<Listener>();

  function snapshot(): CaptionTipSnapshot {
    if (cachedSnapshot.activeId === activeId && cachedSnapshot.reason === reason) {
      return cachedSnapshot;
    }
    cachedSnapshot = activeId === null && reason === null ? EMPTY_SNAPSHOT : { activeId, reason };

    return cachedSnapshot;
  }

  function emit() {
    for (const listener of listeners) listener();
  }

  function clearOpenTimer() {
    if (openTimer !== null) clock.clearTimeout(openTimer);
    openTimer = null;
    pendingOpenId = null;
  }

  function clearCloseTimer() {
    if (closeTimer !== null) clock.clearTimeout(closeTimer);
    closeTimer = null;
  }

  function setActive(nextId: string | null, nextReason: CaptionTipReason | null) {
    clearOpenTimer();
    clearCloseTimer();
    if (activeId === nextId && reason === nextReason) return;
    if (activeId !== null && activeId !== nextId) {
      lastClosedId = activeId;
      lastClosedAt = clock.now();
    }
    activeId = nextId;
    reason = nextId === null ? null : nextReason;
    if (nextId === null) {
      lastClosedAt = clock.now();
    }
    emit();
  }

  function handoffDelay(id: string): number {
    if (activeId !== null && activeId !== id) return CAPTION_HANDOFF_MS;
    if (
      lastClosedId !== null &&
      lastClosedId !== id &&
      clock.now() - lastClosedAt <= CAPTION_HANDOFF_WINDOW_MS
    ) {
      return CAPTION_HANDOFF_MS;
    }

    return CAPTION_INTENTIONAL_HOVER_MS;
  }

  function pointerEnter(id: string) {
    // A click pins help until another deliberate action dismisses it.
    if (reason === "pin") return;
    clearCloseTimer();
    clearOpenTimer();
    if (activeId === id) return;
    pendingOpenId = id;
    const delay = handoffDelay(id);

    openTimer = clock.setTimeout(() => {
      openTimer = null;
      pendingOpenId = null;
      setActive(id, "hover");
    }, delay);
  }

  function pointerLeave(id: string) {
    // A fast pass over B cancels its pending handoff. Still close A if the
    // pointer has left both, and never let a late leave cancel a newer target.
    if (pendingOpenId !== null && pendingOpenId !== id) return;
    const leavingHandoff = pendingOpenId === id;

    if (leavingHandoff) clearOpenTimer();
    if (activeId !== id && !(leavingHandoff && reason === "hover")) return;
    if (activeId === null || reason === "pin") return;
    const leavingId = activeId;

    clearCloseTimer();
    const leavingReason = reason;

    closeTimer = clock.setTimeout(() => {
      closeTimer = null;
      if (activeId === leavingId && reason === leavingReason) {
        setActive(null, null);
      }
    }, CAPTION_CLOSE_GRACE_MS);
  }

  return {
    subscribe(listener: Listener) {
      listeners.add(listener);

      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: snapshot,
    getServerSnapshot: (): CaptionTipSnapshot => EMPTY_SNAPSHOT,

    /** Immediate exclusive open (keyboard focus or pin). */
    open(id: string, nextReason: CaptionTipReason) {
      setActive(id, nextReason);
    },

    /** Close only if this id is active; always cancel a pending open for this id. */
    close(id?: string) {
      if (id !== undefined) {
        if (pendingOpenId === id) clearOpenTimer();
        if (activeId !== id) return;
      }
      if (activeId !== null) {
        lastClosedId = activeId;
      }
      setActive(null, null);
    },

    cancelPending(id?: string) {
      if (id !== undefined && pendingOpenId !== id) return;
      clearOpenTimer();
    },

    pointerEnter,
    pointerLeave,

    /** Keyboard blur: grace close so Popover mount churn does not cancel focus-open. */
    blur(id: string) {
      pointerLeave(id);
    },

    /** Entering the open caption cancels a pending close. */
    hold(id: string) {
      if (activeId !== id) return;
      clearOpenTimer();
      clearCloseTimer();
    },

    dispose() {
      clearOpenTimer();
      clearCloseTimer();
      listeners.clear();
      lastClosedId = null;
      lastClosedAt = 0;
      activeId = null;
      reason = null;
      cachedSnapshot = EMPTY_SNAPSHOT;
    },
  };
}

export type CaptionTipController = ReturnType<typeof createCaptionTipController>;
