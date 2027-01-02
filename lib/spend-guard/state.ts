import { SPEND_POLICY, type SpendPolicy } from "./policy";

/**
 * The spend guard's whole per-account state, and the pure transitions on it. The store commits
 * each transition with compare-and-set, so these functions are the only place limits are decided
 * and tests exercise exactly the logic production runs.
 */
/** Only the owner-scoped binding digest and unused allowance cross the queue boundary. */
type AssignmentFund = {
  binding: string;
  remaining: number;
  expiresAt: number;
};

export type SpendHold = {
  reservationId?: string;
  /** Total µ$ held for this call: cold input plus the granted output, with margin. */
  micros: number;
  /** µ$ of the hold that is input; a failed call is charged this part. */
  inputMicros: number;
  /** Output tokens granted, returned again if the same reserve is retried. */
  outputTokens: number;
  /** Rolling-window slot the hold was charged to. */
  slot: number;
  expiresAt: number;
};

export type SpendState = {
  v: 1;
  bucket: { level: number; at: number };
  /** Rolling-window charges: slot index (time / slot width) → µ$. */
  window: Record<string, number>;
  /** Sent inputs stay here for a full second, even when their bills settle immediately. */
  admissions: Array<{ id: string; at: number; micros: number }>;
  holds: Record<string, SpendHold>;
  assignments: Record<string, AssignmentFund>;
};

export type SpendScope = "bucket" | "rolling" | "pace" | "too_large" | "busy";

export type ReserveRequest = {
  holdId: string;
  assignment?: { reservationId: string; binding: string };
  /** Worst-case input cost, priced as if nothing were cached. */
  inputMicros: number;
  /** µ$ per output token (equal to the model's $ per million output tokens). */
  outputMicrosPerToken: number;
  maxOutputTokens: number;
  /**
   * When set, the guard may lower the output cap to fit what is left, down to this many tokens.
   * Only for callers that apply the returned cap to the call.
   */
  minOutputTokens?: number;
};

export type ReserveGrant = {
  ok: true;
  holdId: string;
  reservedMicros: number;
  maxOutputTokens: number;
  /** Time the atomic admission took place. */
  startAt: number;
};

export type ReserveRefusal = {
  ok: false;
  scope: SpendScope;
  /** Earliest time the same request could be admitted; null when it never can. */
  resumeAt: number | null;
};

export type ReserveOutcome = ReserveGrant | ReserveRefusal;

export type SettleOutcome =
  /** The call finished: charge what it actually cost. */
  | { kind: "completed"; actualMicros: number }
  /** The call was never sent: return the hold and its paced slot. */
  | { kind: "released" }
  /** The call was sent and failed: charge its input, which the provider may bill. */
  | { kind: "failed" }
  /** The outcome is unknown: keep the whole hold charged. */
  | { kind: "unknown" };

export type SpendSnapshot = {
  bucketMicros: number;
  rollingMicros: number;
  heldMicros: number;
  /** What a new call could reserve right now. */
  availableMicros: number;
};

export function emptySpendState(now: number, policy: SpendPolicy = SPEND_POLICY): SpendState {
  return {
    v: 1,
    bucket: { level: policy.bucketCapacityMicros, at: now },
    window: {},
    admissions: [],
    holds: {},
    assignments: {},
  };
}

const refillPerMs = (policy: SpendPolicy) => policy.bucketRefillMicrosPerHour / 3_600_000;
const round = (micros: number) => Math.round(micros * 1000) / 1000;

/** Refill the bucket, drop window slots older than five hours and holds past their TTL. */
export function advance(state: SpendState, now: number, policy: SpendPolicy = SPEND_POLICY) {
  const elapsed = Math.max(0, now - state.bucket.at);
  const level = Math.min(
    policy.bucketCapacityMicros,
    state.bucket.level + elapsed * refillPerMs(policy)
  );
  const oldestSlot = Math.floor((now - policy.rollingWindowMs) / policy.rollingSlotMs);
  const window: Record<string, number> = {};

  for (const [slot, micros] of Object.entries(state.window)) {
    if (Number(slot) >= oldestSlot && micros > 0) window[slot] = micros;
  }

  const holds: Record<string, SpendHold> = {};

  // An expired hold stays charged: it was debited when reserved and is never refunded.
  for (const [id, hold] of Object.entries(state.holds)) {
    if (hold.expiresAt > now) holds[id] = hold;
  }

  return {
    ...state,
    bucket: { level: round(level), at: Math.max(now, state.bucket.at) },
    window,
    admissions: state.admissions.filter((item) => item.at > now - 1000),
    assignments: Object.fromEntries(
      Object.entries(state.assignments).filter(([, fund]) => fund.expiresAt > now)
    ),
    holds,
  } satisfies SpendState;
}

function windowSum(state: SpendState): number {
  return Object.values(state.window).reduce((sum, micros) => sum + micros, 0);
}

function committed(state: SpendState) {
  return Object.values(state.assignments).reduce((sum, fund) => sum + fund.remaining, 0);
}

/** Earmark funds for a queued worker. Actual debits and pacing occur only at provider dispatch. */
export function allocate(
  state: SpendState,
  request: { reservationId: string; binding: string; ceiling: number; cold: number },
  now: number,
  policy: SpendPolicy = SPEND_POLICY
): { state: SpendState; granted: boolean } {
  const current = advance(state, now, policy);
  const { reservationId, binding, ceiling, cold } = request;
  const funds = snapshotSpend(current, now, policy);

  if (
    !Number.isSafeInteger(ceiling) ||
    !Number.isSafeInteger(cold) ||
    cold < 0 ||
    cold > policy.paceMicrosPerSecond ||
    ceiling < cold ||
    ceiling <= 0 ||
    ceiling > funds.availableMicros ||
    !binding ||
    !reservationId ||
    Object.hasOwn(current.assignments, reservationId) ||
    Object.values(current.assignments).some((entry) => entry.binding === binding) ||
    Object.keys(current.assignments).length >= policy.maxOpenHolds
  ) {
    return { state: current, granted: false };
  }
  current.assignments[reservationId] = {
    binding,
    remaining: ceiling,
    expiresAt: now + policy.holdTtlMs,
  };

  return { state: current, granted: true };
}

export function snapshotSpend(
  state: SpendState,
  now: number,
  policy: SpendPolicy = SPEND_POLICY
): SpendSnapshot {
  const current = advance(state, now, policy);
  const rollingMicros = windowSum(current);

  return {
    bucketMicros: current.bucket.level,
    rollingMicros,
    heldMicros:
      committed(current) + Object.values(current.holds).reduce((sum, hold) => sum + hold.micros, 0),
    availableMicros: Math.max(
      0,
      Math.min(current.bucket.level, policy.rollingCapMicros - rollingMicros) - committed(current)
    ),
  };
}

/** When `needed` µ$ will fit both the bucket and the rolling window, or null if it never can. */
export function resumeTimeFor(
  state: SpendState,
  needed: number,
  now: number,
  policy: SpendPolicy = SPEND_POLICY
): { at: number | null; scope: "bucket" | "rolling" | "too_large" } {
  if (needed > policy.bucketCapacityMicros || needed > policy.rollingCapMicros) {
    return { at: null, scope: "too_large" };
  }

  const current = advance(state, now, policy);

  if (committed(current) > 0) {
    // Walk expiries in order. Early completion can make the funds available sooner.
    for (const fund of Object.values(current.assignments).sort(
      (a, b) => a.expiresAt - b.expiresAt
    )) {
      if (snapshotSpend(current, fund.expiresAt, policy).availableMicros >= needed) {
        return { at: fund.expiresAt, scope: "bucket" };
      }
    }
  }
  const bucketAt =
    current.bucket.level >= needed
      ? now
      : now + Math.ceil((needed - current.bucket.level) / refillPerMs(policy));
  let rolling = windowSum(current);
  let rollingAt = now;

  if (rolling + needed > policy.rollingCapMicros) {
    const slots = Object.entries(current.window)
      .map(([slot, micros]) => [Number(slot), micros] as const)
      .sort((a, b) => a[0] - b[0]);

    for (const [slot, micros] of slots) {
      rolling -= micros;
      // A slot leaves the window once its whole minute is older than five hours.
      rollingAt = (slot + 1) * policy.rollingSlotMs + policy.rollingWindowMs;
      if (rolling + needed <= policy.rollingCapMicros) break;
    }
  }

  return bucketAt >= rollingAt
    ? { at: bucketAt, scope: "bucket" }
    : { at: rollingAt, scope: "rolling" };
}

/**
 * Reserve the worst case for one model call. Admits it only if the bucket and the rolling
 * window both cover the full hold. Only a committed admission may start a call.
 * A retry must compete again when the oldest entry expires, never pre-book a future slot.
 */
export function reserve(
  state: SpendState,
  request: ReserveRequest,
  now: number,
  policy: SpendPolicy = SPEND_POLICY
): { state: SpendState; outcome: ReserveOutcome } {
  if (
    !/^[a-zA-Z0-9_-]{1,120}$/.test(request.holdId) ||
    ![request.inputMicros, request.outputMicrosPerToken].every(
      (n) => Number.isFinite(n) && n >= 0
    ) ||
    !Number.isSafeInteger(request.maxOutputTokens) ||
    request.maxOutputTokens < 0 ||
    (request.minOutputTokens !== undefined &&
      (!Number.isSafeInteger(request.minOutputTokens) ||
        request.minOutputTokens < 0 ||
        request.minOutputTokens > request.maxOutputTokens))
  ) {
    throw new Error("Invalid spend reservation");
  }
  // A backward clock adjustment cannot move a debit into an earlier window.
  now = Math.max(now, state.bucket.at);
  const current = advance(state, now, policy);

  if (
    Object.hasOwn(current.holds, request.holdId) ||
    current.admissions.some((item) => item.id === request.holdId)
  ) {
    return { state: current, outcome: { ok: false, scope: "busy", resumeAt: null } };
  }
  const cold = Math.ceil(request.inputMicros);

  if (cold > policy.paceMicrosPerSecond) {
    return { state: current, outcome: { ok: false, scope: "too_large", resumeAt: null } };
  }
  if (Object.keys(current.holds).length >= policy.maxOpenHolds) {
    return { state: current, outcome: { ok: false, scope: "busy", resumeAt: now + 1000 } };
  }

  const margin = policy.reserveMargin;
  const input = Math.max(0, request.inputMicros) * margin;
  const perToken = Math.max(0, request.outputMicrosPerToken) * margin;
  const unallocated =
    Math.min(current.bucket.level, policy.rollingCapMicros - windowSum(current)) -
    committed(current);
  const reservationId = request.assignment?.reservationId;
  const fund =
    reservationId && Object.hasOwn(current.assignments, reservationId)
      ? current.assignments[reservationId]
      : undefined;

  if (
    request.assignment &&
    (!fund ||
      request.assignment.binding !== fund.binding ||
      Object.values(current.holds).some((hold) => hold.reservationId === reservationId))
  ) {
    return { state: current, outcome: { ok: false, scope: "busy", resumeAt: null } };
  }
  // Count this worker's existing allowance once. Other providers have no access to it.
  const available = fund ? Math.min(unallocated + fund.remaining, fund.remaining) : unallocated;
  let outputTokens = Math.max(0, Math.floor(request.maxOutputTokens));

  if (input + outputTokens * perToken > available && request.minOutputTokens !== undefined) {
    const fits = perToken > 0 ? Math.floor((available - input) / perToken) : outputTokens;

    outputTokens = Math.min(outputTokens, Math.max(fits, 0));
  }

  const floor = Math.min(request.minOutputTokens ?? outputTokens, request.maxOutputTokens);
  const total = round(input + outputTokens * perToken);

  if (total > available || outputTokens < floor) {
    const needed = round(input + floor * perToken);

    if (fund) return { state: current, outcome: { ok: false, scope: "too_large", resumeAt: null } };
    const resume = resumeTimeFor(current, needed, now, policy);

    return { state: current, outcome: { ok: false, scope: resume.scope, resumeAt: resume.at } };
  }

  let recent = current.admissions.reduce((sum, entry) => sum + entry.micros, 0);

  if (
    recent + cold > policy.paceMicrosPerSecond ||
    current.admissions.length >= policy.maxPaceEntries
  ) {
    let retryAt = now + 1000;

    for (const entry of current.admissions) {
      recent -= entry.micros;
      retryAt = entry.at + 1000;
      if (recent + cold <= policy.paceMicrosPerSecond) break;
    }

    return { state: current, outcome: { ok: false, scope: "pace", resumeAt: retryAt } };
  }

  if (fund && reservationId) {
    current.assignments[reservationId] = {
      ...fund,
      remaining: round(fund.remaining - total),
      expiresAt: now + policy.holdTtlMs,
    };
  }
  const slot = Math.floor(now / policy.rollingSlotMs);

  return {
    state: {
      ...current,
      bucket: { ...current.bucket, level: round(current.bucket.level - total) },
      window: { ...current.window, [slot]: round((current.window[slot] ?? 0) + total) },
      admissions: [...current.admissions, { id: request.holdId, at: now, micros: cold }],
      holds: {
        ...current.holds,
        [request.holdId]: {
          ...(reservationId ? { reservationId } : {}),
          micros: total,
          inputMicros: round(input),
          outputTokens,
          slot,
          expiresAt: now + policy.holdTtlMs,
        },
      },
    },
    outcome: {
      ok: true,
      holdId: request.holdId,
      reservedMicros: total,
      maxOutputTokens: outputTokens,
      startAt: now,
    },
  };
}

/**
 * Settle a hold against what the call really cost. Unknown or already-settled holds are a no-op,
 * so a retried settle never refunds or charges twice. A call that cost more than its hold is
 * charged the difference: the bucket can go below zero, and later calls wait for the refill.
 */
export function settle(
  state: SpendState,
  holdId: string,
  outcome: SettleOutcome,
  now: number,
  policy: SpendPolicy = SPEND_POLICY
): { state: SpendState; settled: boolean; chargedMicros: number } {
  const current = advance(state, now, policy);
  const hold = current.holds[holdId];

  if (!Object.hasOwn(current.holds, holdId) || !hold)
    return { state: current, settled: false, chargedMicros: 0 };

  const charged =
    outcome.kind === "completed"
      ? Number.isFinite(outcome.actualMicros) && outcome.actualMicros >= 0
        ? outcome.actualMicros
        : hold.micros
      : outcome.kind === "released"
        ? 0
        : outcome.kind === "failed"
          ? hold.inputMicros
          : hold.micros;
  const refund = hold.micros - charged;
  const holds = { ...current.holds };

  delete holds[holdId];

  if (hold.reservationId && Object.hasOwn(current.assignments, hold.reservationId)) {
    const fund = current.assignments[hold.reservationId];

    current.assignments[hold.reservationId] = {
      ...fund,
      remaining: Math.max(0, round(fund.remaining + refund)),
    };
  }
  const window = { ...current.window };
  const slotKey = String(hold.slot);

  // Adjust the slot the hold was charged to while it is still inside the window.
  if (slotKey in window) {
    window[slotKey] = round(Math.max(0, window[slotKey] - refund));
  }

  return {
    state: {
      ...current,
      bucket: {
        ...current.bucket,
        level: round(Math.min(policy.bucketCapacityMicros, current.bucket.level + refund)),
      },
      window,
      admissions:
        outcome.kind === "released"
          ? current.admissions.filter((item) => item.id !== holdId)
          : current.admissions,
      holds,
    },
    settled: true,
    chargedMicros: charged,
  };
}
