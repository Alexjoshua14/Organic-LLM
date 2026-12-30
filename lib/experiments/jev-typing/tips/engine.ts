/**
 * Client engine for typing tips. Event-driven, never polled: each input event resets the pause
 * timers, and only a pause runs the cheap triggers. At most one Jev call and one tip at a time;
 * a dismissed tip never returns; a shown tip cools down before it can show again.
 */

import type { InputEvent, InputEventKind, SendKey, ThreadLine, TipHint, TipId } from "./types";

import { TIP_MODULES, TIP_PRIORITY } from "./modules";
import { INPUT_EVENT_WINDOW } from "./types";

/** A shown tip nobody acts on hides after this and counts as ignored. */
export const TIP_IGNORE_MS = 15_000;
/** Thread lines sent to Jev for tips that need the thread. */
const THREAD_LINES = 6;
const THREAD_LINE_CHARS = 280;

export type TipPayload = {
  tipId: TipId;
  variant: string;
  /** Gaps only: `dt` is ms since the previous event (0 for the first). */
  events: { k: InputEventKind; dt: number }[];
  draft?: string;
  thread?: ThreadLine[];
};

export type TipAnswer =
  | { ok: true; probability: number; costUsd: number | null; ms: number }
  | { ok: false; error: string; ms: number };

export type TipStats = {
  asks: number;
  /** Jev said show, but the user typed again before the answer landed. */
  late: number;
  shows: number;
  accepts: number;
  dismisses: number;
  ignores: number;
  errors: number;
  costUsd: number;
  lastConfidence: number | null;
  lastMs: number | null;
};

export type ShownTip = { id: TipId; variant: string; hint: TipHint; confidence: number };

export type TipEngineState = {
  shown: ShownTip | null;
  asking: TipId | null;
  stats: Record<TipId, TipStats>;
  dismissed: TipId[];
  totalCostUsd: number;
};

export type TipEngineOptions = {
  enabled: ReadonlySet<TipId>;
  threshold: number;
  sendKey: SendKey;
  thread: readonly ThreadLine[];
};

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

function emptyStats(): TipStats {
  return {
    asks: 0,
    late: 0,
    shows: 0,
    accepts: 0,
    dismisses: 0,
    ignores: 0,
    errors: 0,
    costUsd: 0,
    lastConfidence: null,
    lastMs: null,
  };
}

/** Pure: the request body for one tip. Text and thread only go when the module needs them. */
export function buildTipPayload(args: {
  tipId: TipId;
  variant: string;
  events: readonly InputEvent[];
  draft: string;
  thread: readonly ThreadLine[];
}): TipPayload {
  const tip = TIP_MODULES[args.tipId];
  const events = args.events.slice(-INPUT_EVENT_WINDOW).map((event, i, all) => ({
    k: event.kind,
    dt: i === 0 ? 0 : Math.round(event.at - all[i - 1].at),
  }));
  const payload: TipPayload = { tipId: args.tipId, variant: args.variant, events };

  if (tip.needsText) payload.draft = args.draft;
  if (tip.needsThread) {
    payload.thread = args.thread
      .slice(-THREAD_LINES)
      .map((line) => ({ role: line.role, text: line.text.slice(0, THREAD_LINE_CHARS) }));
  }

  return payload;
}

export class TipEngine {
  private events: InputEvent[] = [];
  private draft = "";
  private timers: unknown[] = [];
  private ignoreTimer: unknown = null;
  private cooldownUntil = new Map<TipId, number>();
  private lastAskedSignature = new Map<TipId, string>();
  private eventCount = 0;
  private listeners = new Set<() => void>();
  private state: TipEngineState;

  constructor(
    private readonly ask: (payload: TipPayload) => Promise<TipAnswer>,
    private options: TipEngineOptions,
    dismissed: readonly TipId[],
    private readonly onDismiss: (dismissed: TipId[]) => void,
    private readonly clock: Clock = defaultClock
  ) {
    this.state = {
      shown: null,
      asking: null,
      stats: Object.fromEntries(TIP_PRIORITY.map((id) => [id, emptyStats()])) as Record<
        TipId,
        TipStats
      >,
      dismissed: [...dismissed],
      totalCostUsd: 0,
    };
  }

  // --- external store -------------------------------------------------------------------------

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  getState = () => this.state;

  private emit(patch: Partial<TipEngineState>) {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) listener();
  }

  private bumpStats(id: TipId, patch: (stats: TipStats) => Partial<TipStats>, costUsd = 0) {
    const stats = { ...this.state.stats, [id]: { ...this.state.stats[id] } };

    Object.assign(stats[id], patch(stats[id]));
    this.emit({ stats, totalCostUsd: this.state.totalCostUsd + costUsd });
  }

  // --- inputs ---------------------------------------------------------------------------------

  configure(next: Partial<TipEngineOptions>) {
    this.options = { ...this.options, ...next };
    if (this.state.shown && !this.options.enabled.has(this.state.shown.id)) this.hide();
  }

  setDraft(text: string) {
    this.draft = text;
    if (!text.trim()) {
      this.events = [];
      if (this.state.shown) this.ignore();
    }
  }

  input(kind: InputEventKind) {
    this.events.push({ kind, at: this.clock.now() });
    if (this.events.length > INPUT_EVENT_WINDOW) this.events.shift();
    this.eventCount += 1;
    this.schedulePauses();
  }

  /** The message was sent: a tip still up was ignored. */
  submitted() {
    if (this.state.shown) this.ignore();
    this.events = [];
  }

  accept(actionId: string) {
    const shown = this.state.shown;

    if (!shown) return;
    this.bumpStats(shown.id, (s) => ({ accepts: s.accepts + 1 }));
    this.coolDown(shown.id);
    this.hide();
    void actionId;
  }

  dismiss() {
    const shown = this.state.shown;

    if (!shown) return;
    this.bumpStats(shown.id, (s) => ({ dismisses: s.dismisses + 1 }));

    const dismissed = [...new Set([...this.state.dismissed, shown.id])];

    this.emit({ dismissed });
    this.onDismiss(dismissed);
    this.hide();
  }

  resetDismissed() {
    this.emit({ dismissed: [] });
    this.onDismiss([]);
    this.cooldownUntil.clear();
  }

  dispose() {
    this.clearTimers();
    if (this.ignoreTimer != null) this.clock.clearTimeout(this.ignoreTimer);
    this.listeners.clear();
  }

  // --- pause handling -------------------------------------------------------------------------

  private clearTimers() {
    for (const id of this.timers) this.clock.clearTimeout(id);
    this.timers = [];
  }

  private schedulePauses() {
    this.clearTimers();

    const pauses = new Set([...this.options.enabled].map((id) => TIP_MODULES[id].pauseMs));

    for (const pauseMs of pauses) {
      this.timers.push(this.clock.setTimeout(() => void this.onPause(pauseMs), pauseMs));
    }
  }

  private async onPause(pauseMs: number) {
    if (this.state.shown || this.state.asking) return;

    const now = this.clock.now();
    const ctx = {
      draft: this.draft,
      events: this.events,
      pauseMs,
      sendKey: this.options.sendKey,
      thread: this.options.thread,
    };

    for (const id of TIP_PRIORITY) {
      const tip = TIP_MODULES[id];

      if (tip.pauseMs !== pauseMs || !this.options.enabled.has(id)) continue;
      if (this.state.dismissed.includes(id)) continue;
      if ((this.cooldownUntil.get(id) ?? 0) > now) continue;

      const variant = tip.trigger(ctx);

      if (!variant) continue;

      // Don't ask twice about the same moment.
      const signature = `${variant}:${tip.needsText ? this.draft : this.eventCount}`;

      if (this.lastAskedSignature.get(id) === signature) continue;
      this.lastAskedSignature.set(id, signature);

      await this.askJev(id, variant);

      return;
    }
  }

  private async askJev(id: TipId, variant: string) {
    const eventCountAtAsk = this.eventCount;

    this.emit({ asking: id });

    const answer = await this.ask(
      buildTipPayload({
        tipId: id,
        variant,
        events: this.events,
        draft: this.draft,
        thread: this.options.thread,
      })
    ).catch((error: unknown): TipAnswer => ({ ok: false, error: String(error), ms: 0 }));

    this.emit({ asking: null });

    if (!answer.ok) {
      this.bumpStats(id, (s) => ({ asks: s.asks + 1, errors: s.errors + 1, lastMs: answer.ms }));

      return;
    }

    const cost = answer.costUsd ?? 0;
    const show = answer.probability >= this.options.threshold;
    const late = show && this.eventCount !== eventCountAtAsk;

    this.bumpStats(
      id,
      (s) => ({
        asks: s.asks + 1,
        costUsd: s.costUsd + cost,
        lastConfidence: answer.probability,
        lastMs: answer.ms,
        late: s.late + (late ? 1 : 0),
      }),
      cost
    );

    if (!show || late || this.state.shown || !this.options.enabled.has(id)) return;

    const tip = TIP_MODULES[id];

    this.bumpStats(id, (s) => ({ shows: s.shows + 1 }));
    this.emit({
      shown: { id, variant, hint: tip.hint(variant), confidence: answer.probability },
    });
    this.ignoreTimer = this.clock.setTimeout(() => this.ignore(), TIP_IGNORE_MS);
  }

  private ignore() {
    const shown = this.state.shown;

    if (!shown) return;
    this.bumpStats(shown.id, (s) => ({ ignores: s.ignores + 1 }));
    this.coolDown(shown.id);
    this.hide();
  }

  private coolDown(id: TipId) {
    this.cooldownUntil.set(id, this.clock.now() + TIP_MODULES[id].cooldownMs);
  }

  private hide() {
    if (this.ignoreTimer != null) this.clock.clearTimeout(this.ignoreTimer);
    this.ignoreTimer = null;
    if (this.state.shown) this.emit({ shown: null });
  }
}
