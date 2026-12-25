/**
 * Session telemetry for the Jev typing experiment. Plain mutable state outside React: the
 * scheduler writes on every event, the dashboard reads a snapshot on its own slow tick, so
 * nothing here can re-render the composer.
 */

export type DecisionOutcome = "ok" | "stale" | "error" | "aborted";

export type DecisionRecord = {
  seq: number;
  chars: number;
  startedAt: number;
  endedAt?: number;
  outcome?: DecisionOutcome;
  costUsd?: number;
  /** Server time spent on auth and the plan gate. */
  gateMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  /** Server time spent inside Jev's decide call. */
  modelMs?: number;
  /** Full server handler time; client round trip minus this is network. */
  serverMs?: number;
  error?: string;
};

export type TelemetrySnapshot = {
  /** Applied decisions completed in the last second. */
  dps: number;
  /** Requests dispatched in the last second. */
  rps: number;
  inFlight: number;
  dispatched: number;
  /** Drafts answered from the cache, at no cost. */
  cacheHits: number;
  /** Calls per keystroke this session: the gates' bottom line. */
  callsPerKey: number | null;
  completed: number;
  meanMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  p99Ms: number | null;
  /** Answered (ok + stale) / settled, aborts excluded. */
  successRate: number | null;
  totalCostUsd: number;
  activeMs: number;
  costPerSecUsd: number | null;
  /** Mean split of the round trip, over answered decisions with server timings. */
  split: { networkMs: number; gateMs: number; modelMs: number } | null;
  /** Mean billed cost of one decision that reported a cost. */
  costPerDecisionUsd: number | null;
  /** Mean tokens per decision that reported usage. */
  tokens: { input: number; output: number } | null;
  outcomes: Record<DecisionOutcome, number>;
  /** Records still worth drawing (newest last). */
  recent: DecisionRecord[];
  keystrokes: number[];
};

/** Activity keeps the cost clock running this long after the last keystroke or response. */
export const ACTIVE_GRACE_MS = 1_500;
const DPS_WINDOW_MS = 1_000;

/** How much history the timeline can draw. */
export const RECENT_WINDOW_MS = 20_000;
const MAX_RECORDS = 600;

/** Nearest-rank percentile of an ascending array. */
export function percentile(sorted: readonly number[], p: number): number | null {
  if (sorted.length === 0) return null;

  const rank = Math.ceil((p / 100) * sorted.length);

  return sorted[Math.min(sorted.length - 1, Math.max(0, rank - 1))];
}

export class TypingTelemetry {
  private records: DecisionRecord[] = [];
  private bySeq = new Map<number, DecisionRecord>();
  private latencies: number[] = [];
  private sortedCache: number[] | null = null;
  private keyTimes: number[] = [];
  private totalCost = 0;
  private activeMs = 0;
  private lastTouch: number | null = null;
  private counts = { dispatched: 0, completed: 0 };
  private outcomes: Record<DecisionOutcome, number> = { ok: 0, stale: 0, error: 0, aborted: 0 };
  private splitSums = { network: 0, gate: 0, model: 0, n: 0 };
  private inFlight = 0;
  private costed = 0;
  private cacheHits = 0;
  private totalKeystrokes = 0;
  private tokenSums = { input: 0, output: 0, n: 0 };

  /** Accrue active time: gaps up to the grace window count, longer gaps are idle. */
  touch(now: number): void {
    if (this.lastTouch != null) {
      this.activeMs += Math.min(Math.max(0, now - this.lastTouch), ACTIVE_GRACE_MS);
    }
    this.lastTouch = now;
  }

  /** A draft answered from the client cache instead of a call. */
  cacheHit(): void {
    this.cacheHits += 1;
  }

  keystroke(now: number): void {
    this.totalKeystrokes += 1;
    this.touch(now);
    this.keyTimes.push(now);
    if (this.keyTimes.length > MAX_RECORDS)
      this.keyTimes.splice(0, this.keyTimes.length - MAX_RECORDS);
  }

  dispatch(seq: number, chars: number, now: number): void {
    this.touch(now);
    const record: DecisionRecord = { seq, chars, startedAt: now };

    this.records.push(record);
    this.bySeq.set(seq, record);
    this.counts.dispatched += 1;
    this.inFlight += 1;

    if (this.records.length > MAX_RECORDS) {
      for (const old of this.records.splice(0, this.records.length - MAX_RECORDS)) {
        this.bySeq.delete(old.seq);
      }
    }
  }

  settle(
    seq: number,
    now: number,
    result: Pick<
      DecisionRecord,
      | "outcome"
      | "costUsd"
      | "gateMs"
      | "modelMs"
      | "serverMs"
      | "error"
      | "inputTokens"
      | "outputTokens"
    >
  ): void {
    const record = this.bySeq.get(seq);

    if (!record || record.outcome) return;

    this.touch(now);
    Object.assign(record, result, { endedAt: now });
    this.inFlight = Math.max(0, this.inFlight - 1);
    this.counts.completed += 1;
    this.outcomes[result.outcome ?? "error"] += 1;

    if (result.costUsd) {
      this.totalCost += result.costUsd;
      this.costed += 1;
    }
    if (result.inputTokens != null || result.outputTokens != null) {
      this.tokenSums.input += result.inputTokens ?? 0;
      this.tokenSums.output += result.outputTokens ?? 0;
      this.tokenSums.n += 1;
    }

    if (result.outcome === "ok" || result.outcome === "stale") {
      const rtt = now - record.startedAt;

      this.latencies.push(rtt);
      this.sortedCache = null;

      if (result.serverMs != null && result.gateMs != null && result.modelMs != null) {
        this.splitSums.network += Math.max(0, rtt - result.serverMs);
        this.splitSums.gate += result.gateMs;
        this.splitSums.model += result.modelMs;
        this.splitSums.n += 1;
      }
    }
  }

  snapshot(now: number): TelemetrySnapshot {
    // In-flight work keeps the clock running even with no new events.
    if (this.inFlight > 0) this.touch(now);

    const sorted = (this.sortedCache ??= [...this.latencies].sort((a, b) => a - b));
    const mean = sorted.length ? sorted.reduce((sum, ms) => sum + ms, 0) / sorted.length : null;
    const windowStart = now - DPS_WINDOW_MS;
    let dps = 0;
    let rps = 0;

    for (let i = this.records.length - 1; i >= 0; i--) {
      const record = this.records[i];

      if (record.startedAt >= windowStart) rps += 1;
      if (record.outcome === "ok" && (record.endedAt ?? 0) >= windowStart) dps += 1;
      if (record.startedAt < now - RECENT_WINDOW_MS && record.endedAt != null) break;
    }

    const answered = this.outcomes.ok + this.outcomes.stale;
    const settled = answered + this.outcomes.error;
    const { n } = this.splitSums;
    const recentStart = now - RECENT_WINDOW_MS;

    return {
      dps,
      rps,
      inFlight: this.inFlight,
      dispatched: this.counts.dispatched,
      cacheHits: this.cacheHits,
      callsPerKey: this.totalKeystrokes ? this.counts.dispatched / this.totalKeystrokes : null,
      completed: this.counts.completed,
      meanMs: mean,
      p50Ms: percentile(sorted, 50),
      p95Ms: percentile(sorted, 95),
      p99Ms: percentile(sorted, 99),
      successRate: settled ? answered / settled : null,
      totalCostUsd: this.totalCost,
      activeMs: this.activeMs,
      costPerSecUsd: this.activeMs > 0 ? this.totalCost / (this.activeMs / 1000) : null,
      split: n
        ? {
            networkMs: this.splitSums.network / n,
            gateMs: this.splitSums.gate / n,
            modelMs: this.splitSums.model / n,
          }
        : null,
      costPerDecisionUsd: this.costed ? this.totalCost / this.costed : null,
      tokens: this.tokenSums.n
        ? {
            input: this.tokenSums.input / this.tokenSums.n,
            output: this.tokenSums.output / this.tokenSums.n,
          }
        : null,
      outcomes: { ...this.outcomes },
      recent: this.records.filter((r) => (r.endedAt ?? now) >= recentStart).map((r) => ({ ...r })),
      keystrokes: this.keyTimes.filter((t) => t >= recentStart),
    };
  }
}
