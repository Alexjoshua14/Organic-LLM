/**
 * Pipelined decision scheduler for the Jev typing experiment. Typing only ever writes the latest
 * draft into a slot; dispatches happen at most once per `minIntervalMs`, with up to
 * `maxInFlight` requests open. Responses can land out of order, so only one newer than the last
 * applied decision is applied (latest wins); older ones are counted as stale.
 */

import type { DecisionOutcome, TypingTelemetry } from "./telemetry";

export type SchedulerSendResult<T> =
  | {
      ok: true;
      value: T;
      costUsd?: number;
      gateMs?: number;
      modelMs?: number;
      serverMs?: number;
      inputTokens?: number;
      outputTokens?: number;
    }
  | { ok: false; error: string; costUsd?: number };

export type SchedulerOptions = {
  minIntervalMs: number;
  maxInFlight: number;
  /** Abort older in-flight requests as soon as a newer one is dispatched. */
  abortSuperseded: boolean;
  timeoutMs: number;
  /**
   * Hold mid-word drafts: send only at a word boundary, or once typing pauses for
   * {@link WORD_PAUSE_MS}. A half-typed word rarely changes the answer.
   */
  wordGate: boolean;
  /** Answer a draft Jev has already decided (e.g. after a backspace) from memory, free. */
  cache: boolean;
};

/** Mid-word typing idle this long counts as a boundary. */
export const WORD_PAUSE_MS = 250;
/** Drafts shorter than this (after normalising) are not worth a call. */
export const MIN_DRAFT_CHARS = 2;
const CACHE_LIMIT = 256;
const BOUNDARY = /[\s.,!?;:)\]"'…-]$/;

/** Whitespace-insensitive identity of a draft: "hi  there " and "hi there" decide alike. */
export function normalizeDraft(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

type Clock = {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
};

const defaultClock: Clock = {
  now: () => performance.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
};

export class DecisionScheduler<T> {
  private pending: string | null = null;
  private lastSentText: string | null = null;
  private lastDispatchAt = Number.NEGATIVE_INFINITY;
  private seq = 0;
  private appliedSeq = 0;
  private open = new Map<number, AbortController>();
  private timer: unknown = null;
  private paused = false;
  private lastSentKey: string | null = null;
  private wordTimer: unknown = null;
  private wordReleased = false;
  private cache = new Map<string, T>();

  constructor(
    private readonly send: (text: string, signal: AbortSignal) => Promise<SchedulerSendResult<T>>,
    private readonly onApply: (value: T, seq: number, text: string) => void,
    private readonly telemetry: TypingTelemetry,
    private options: SchedulerOptions,
    private readonly clock: Clock = defaultClock
  ) {}

  configure(next: Partial<SchedulerOptions>): void {
    this.options = { ...this.options, ...next };
    this.pump();
  }

  setPaused(paused: boolean): void {
    this.paused = paused;
    if (paused) this.cancelAll();
    else this.pump();
  }

  /** Called on every composer change. Cheap: records the keystroke and schedules a pump. */
  push(text: string): void {
    this.telemetry.keystroke(this.clock.now());
    this.pending = text.trim() ? text : null;
    // Clearing the draft also forgets the last sent text, so retyping it decides again.
    if (this.pending == null) {
      this.lastSentText = null;
      this.lastSentKey = null;
    }
    this.armWordTimer();
    this.pump();
  }

  /** Each keystroke restarts the mid-word pause; when it lapses, the held draft may go. */
  private armWordTimer(): void {
    this.wordReleased = false;
    if (this.wordTimer != null) this.clock.clearTimeout(this.wordTimer);
    this.wordTimer = null;
    if (!this.options.wordGate || this.pending == null) return;
    this.wordTimer = this.clock.setTimeout(() => {
      this.wordTimer = null;
      this.wordReleased = true;
      this.pump();
    }, WORD_PAUSE_MS);
  }

  /**
   * Re-send the current draft even if unchanged (preset switch). Requests still open belong to
   * the old preset: abort them and let go of them, so a late answer is neither applied nor
   * remembered under the new one, and they stop counting against `maxInFlight`.
   */
  refresh(text: string): void {
    for (const controller of this.open.values()) controller.abort();
    this.open.clear();
    this.lastSentText = null;
    this.lastSentKey = null;
    this.cache.clear();
    this.pending = text.trim() ? text : null;
    this.wordReleased = true;
    this.pump();
  }

  dispose(): void {
    this.paused = true;
    this.cancelAll();
  }

  get inFlight(): number {
    return this.open.size;
  }

  private cancelAll(): void {
    if (this.timer != null) this.clock.clearTimeout(this.timer);
    this.timer = null;
    if (this.wordTimer != null) this.clock.clearTimeout(this.wordTimer);
    this.wordTimer = null;
    for (const controller of this.open.values()) controller.abort();
  }

  private pump(): void {
    if (this.paused || this.timer != null) return;
    if (this.pending == null || this.pending === this.lastSentText) return;

    const pending = this.pending;
    const key = normalizeDraft(pending);

    if (key.length < MIN_DRAFT_CHARS) return;
    // Only whitespace changed: same decision.
    if (key === this.lastSentKey) {
      this.lastSentText = pending;

      return;
    }

    const cached = this.options.cache ? this.cache.get(key) : undefined;

    if (cached !== undefined) {
      // Newer than anything in flight, so older answers landing later are stale.
      this.appliedSeq = this.seq;
      this.lastSentText = pending;
      this.lastSentKey = key;
      this.telemetry.cacheHit();
      this.onApply(cached, this.seq, pending);

      return;
    }

    if (this.options.wordGate && !this.wordReleased && !BOUNDARY.test(pending)) return;

    const now = this.clock.now();
    const wait = this.lastDispatchAt + this.options.minIntervalMs - now;

    if (wait > 0) {
      this.timer = this.clock.setTimeout(() => {
        this.timer = null;
        this.pump();
      }, wait);

      return;
    }

    // At the cap, a settle pumps again. With abortSuperseded, dispatch aborts the older ones.
    if (this.open.size >= this.options.maxInFlight && !this.options.abortSuperseded) return;

    this.dispatch(pending, now);
  }

  private dispatch(text: string, now: number): void {
    const seq = ++this.seq;
    const controller = new AbortController();

    if (this.options.abortSuperseded) {
      for (const open of this.open.values()) open.abort();
    }

    this.open.set(seq, controller);
    this.lastSentText = text;
    this.lastSentKey = normalizeDraft(text);
    this.lastDispatchAt = now;
    this.telemetry.dispatch(seq, text.length, now);

    const signal = AbortSignal.any([
      controller.signal,
      AbortSignal.timeout(this.options.timeoutMs),
    ]);

    this.send(text, signal)
      .then(
        (result) => this.settle(seq, text, result, controller),
        (error: unknown) =>
          this.settle(
            seq,
            text,
            { ok: false, error: error instanceof Error ? error.message : String(error) },
            controller
          )
      )
      .finally(() => {
        this.open.delete(seq);
        this.pump();
      });
  }

  private settle(
    seq: number,
    text: string,
    result: SchedulerSendResult<T>,
    controller: AbortController
  ): void {
    const now = this.clock.now();

    if (controller.signal.aborted) {
      this.telemetry.settle(seq, now, { outcome: "aborted", costUsd: result.costUsd });

      return;
    }

    if (!result.ok) {
      this.telemetry.settle(seq, now, {
        outcome: "error",
        error: result.error,
        costUsd: result.costUsd,
      });

      return;
    }

    const outcome: DecisionOutcome = seq > this.appliedSeq ? "ok" : "stale";

    // Stale or not, the answer is right for its own text.
    this.remember(normalizeDraft(text), result.value);

    this.telemetry.settle(seq, now, {
      outcome,
      costUsd: result.costUsd,
      gateMs: result.gateMs,
      inputTokens: result.inputTokens,
      outputTokens: result.outputTokens,
      modelMs: result.modelMs,
      serverMs: result.serverMs,
    });

    if (outcome === "ok") {
      this.appliedSeq = seq;
      this.onApply(result.value, seq, text);
    }
  }

  private remember(key: string, value: T): void {
    this.cache.delete(key);
    this.cache.set(key, value);
    if (this.cache.size > CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value as string);
  }
}
