import { createHash, randomUUID } from "node:crypto";

import { SPEND_POLICY, type SpendPolicy } from "./policy";
import {
  allocate,
  emptySpendState,
  reserve,
  resumeTimeFor,
  settle,
  snapshotSpend,
  type ReserveGrant,
  type ReserveRequest,
  type SettleOutcome,
  type SpendScope,
  type SpendSnapshot,
  type SpendState,
} from "./state";
import { SpendLimitStopError, spendLimitBody, spendUnavailableError } from "./errors";

/**
 * A shared store with compare-and-set. Production uses Redis (`redis-store.ts`); every writer
 * on every server instance goes through `cas`, so two calls can never both spend the same µ$.
 */
export type SpendStore = {
  read(key: string): Promise<string | null>;
  /** Write `next` only if the key still holds `expected` (null: only if the key is absent). */
  cas(key: string, expected: string | null, next: string, ttlMs: number): Promise<boolean>;
};

export type SpendGuardDeps = {
  store: SpendStore;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  policy?: SpendPolicy;
  /** Called when a write still fails after its retries, for logs. Never throws. */
  onStoreFailure?: (operation: "reserve" | "settle" | "snapshot", error: unknown) => void;
};

const ENCODING = "sg1:";
/** Compare-and-set retries under contention, each after a short jittered pause. */
const MAX_CAS_ATTEMPTS = 12;
const CAS_BACKOFF_MS = 8;
/** A paced refusal is retried this many times, waiting for its slot, before it is surfaced. */
const MAX_PACE_RETRIES = 3;

function encode(state: SpendState): string {
  return ENCODING + JSON.stringify(state);
}

function decode(raw: string | null, now: number, policy: SpendPolicy): SpendState {
  if (raw === null) return emptySpendState(now, policy);
  if (!raw.startsWith(ENCODING)) throw new Error("Unknown spend ledger encoding");
  const parsed = JSON.parse(raw.slice(ENCODING.length)) as SpendState;

  // Never interpret an unreadable ledger as a newly funded account.
  if (
    parsed?.v !== 1 ||
    !Number.isFinite(parsed.bucket?.level) ||
    parsed.bucket.level > policy.bucketCapacityMicros ||
    !Number.isFinite(parsed.bucket.at) ||
    !parsed.window ||
    !parsed.holds ||
    !parsed.assignments ||
    !Array.isArray(parsed.admissions) ||
    !Object.values(parsed.assignments).every(
      (fund) =>
        Number.isFinite(fund.remaining) &&
        fund.remaining >= 0 &&
        typeof fund.binding === "string" &&
        typeof fund.expiresAt === "number" &&
        Number.isFinite(fund.expiresAt)
    ) ||
    !Object.entries(parsed.window).every(
      ([slot, micros]) =>
        Number.isSafeInteger(Number(slot)) && Number.isFinite(micros) && micros >= 0
    ) ||
    !parsed.admissions.every(
      (item) => Number.isFinite(item.at) && Number.isFinite(item.micros) && item.micros >= 0
    ) ||
    !Object.values(parsed.holds).every(
      (hold) =>
        Number.isFinite(hold.micros) &&
        hold.micros >= 0 &&
        Number.isFinite(hold.inputMicros) &&
        hold.inputMicros >= 0 &&
        Number.isSafeInteger(hold.slot) &&
        Number.isFinite(hold.expiresAt)
    )
  ) {
    throw new Error("Invalid spend ledger");
  }

  return parsed;
}

/** An in-process store with the same CAS contract, for tests and offline simulations. */
export function createMemorySpendStore(): SpendStore & { values: Map<string, string> } {
  const values = new Map<string, string>();

  return {
    values,
    read: async (key) => values.get(key) ?? null,
    cas: async (key, expected, next) => {
      if ((values.get(key) ?? null) !== expected) return false;
      values.set(key, next);

      return true;
    },
  };
}

export function spendKey(ownerId: string): string {
  if (!ownerId?.trim()) throw new Error("Account required for spend guard");

  return `spend-guard:v1:${createHash("sha256").update(ownerId).digest("hex")}`;
}

/** Keep state until a drained bucket has fully refilled and the window has emptied. */
function stateTtlMs(state: SpendState, policy: SpendPolicy): number {
  const deficit = Math.max(0, policy.bucketCapacityMicros - state.bucket.level);
  const refillMs = (deficit / policy.bucketRefillMicrosPerHour) * 3_600_000;

  return Math.ceil(Math.max(refillMs, policy.rollingWindowMs, policy.holdTtlMs) + 3_600_000);
}

export const defaultSleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason ?? new Error("Aborted"));
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error("Aborted"));
    };

    signal?.addEventListener("abort", onAbort, { once: true });
  });

export type SpendGuard = ReturnType<typeof createSpendGuard>;

export type SpendStatus =
  | { limited: false; snapshot: SpendSnapshot }
  | { limited: true; snapshot: SpendSnapshot; scope: SpendScope; resumeAt: number | null };

export function createSpendGuard(deps: SpendGuardDeps) {
  const policy = deps.policy ?? SPEND_POLICY;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? defaultSleep;
  const report = (operation: "reserve" | "settle" | "snapshot", error: unknown) => {
    try {
      deps.onStoreFailure?.(operation, error);
    } catch {
      /* logging must never change the outcome */
    }
  };

  /** Read, apply a pure transition, and commit it with CAS; retry on a lost race. */
  async function transact<T>(
    ownerId: string,
    step: (state: SpendState, at: number) => { next: SpendState | null; result: T }
  ): Promise<T> {
    const key = spendKey(ownerId);

    for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt += 1) {
      const raw = await deps.store.read(key);
      const at = now();
      const { next, result } = step(decode(raw, at, policy), at);

      if (next === null) return result;
      if (await deps.store.cas(key, raw, encode(next), stateTtlMs(next, policy))) return result;
      await sleep(CAS_BACKOFF_MS * (attempt + 1) * (0.5 + Math.random()));
    }

    throw new Error("Spend guard write contention");
  }

  /**
   * Reserve a call only when the whole cold input fits the last second. Resolves when it may be
   * sent; throws `SpendLimitStopError` when it may not. An abort while waiting releases the hold.
   */
  async function reserveSpend(
    ownerId: string,
    request: Omit<ReserveRequest, "holdId"> & { holdId?: string },
    options: { signal?: AbortSignal } = {}
  ): Promise<ReserveGrant> {
    const full: ReserveRequest = { ...request, holdId: request.holdId ?? randomUUID() };

    for (let attempt = 0; ; attempt += 1) {
      options.signal?.throwIfAborted();
      let outcome;

      try {
        outcome = await transact(ownerId, (state, at) => {
          const applied = reserve(state, full, at, policy);

          return { next: applied.outcome.ok ? applied.state : null, result: applied.outcome };
        });
      } catch (error) {
        report("reserve", error);
        throw spendUnavailableError();
      }

      if (outcome.ok) {
        if (options.signal?.aborted) {
          await settleSpend(ownerId, full.holdId, { kind: "released" });
          options.signal.throwIfAborted();
        }

        return outcome;
      }

      // A paced refusal clears within seconds: wait for the slot and try again, a few times.
      if (outcome.scope === "pace" && outcome.resumeAt !== null && attempt < MAX_PACE_RETRIES) {
        await sleep(Math.max(0, outcome.resumeAt - now()), options.signal);
        continue;
      }

      throw new SpendLimitStopError(spendLimitBody(outcome.scope, outcome.resumeAt));
    }
  }

  /** Settle a hold. Never throws: a hold that can't be settled stays charged at its worst case. */
  async function settleSpend(
    ownerId: string,
    holdId: string,
    outcome: SettleOutcome
  ): Promise<{ settled: boolean; chargedMicros: number }> {
    try {
      return await transact(ownerId, (state, at) => {
        const applied = settle(state, holdId, outcome, at, policy);

        return {
          next: applied.settled ? applied.state : null,
          result: { settled: applied.settled, chargedMicros: applied.chargedMicros },
        };
      });
    } catch (error) {
      report("settle", error);

      return { settled: false, chargedMicros: 0 };
    }
  }

  /**
   * Whether a typical next call could start, without changing anything. Routes use it to refuse
   * before streaming; "Try now" uses it to re-check. It is advisory: admission is decided only
   * by `reserveSpend`, so a stale read can never let a call through.
   */
  async function readSpendStatus(ownerId: string, probeMicros = 0): Promise<SpendStatus> {
    const at = now();
    let state: SpendState;

    try {
      state = decode(await deps.store.read(spendKey(ownerId)), at, policy);
    } catch (error) {
      report("snapshot", error);
      throw spendUnavailableError();
    }

    const snapshot = snapshotSpend(state, at, policy);
    const needed = Math.max(probeMicros, 1);

    if (snapshot.availableMicros >= needed) return { limited: false, snapshot };
    const resume = resumeTimeFor(state, needed, at, policy);

    return { limited: true, snapshot, scope: resume.scope, resumeAt: resume.at };
  }

  async function allocateAssignment(
    ownerId: string,
    binding: string,
    ceiling: number,
    cold: number
  ) {
    const reservationId = randomUUID();

    try {
      return await transact(ownerId, (state, at) => {
        const { state: next, granted } = allocate(
          state,
          { reservationId, binding, ceiling, cold },
          at,
          policy
        );

        return { next: granted ? next : null, result: granted ? reservationId : null };
      });
    } catch (error) {
      report("reserve", error);
      throw spendUnavailableError();
    }
  }

  async function releaseAssignment(ownerId: string, reservationId: string, binding?: string) {
    try {
      return await transact(ownerId, (state) => {
        if (
          !Object.hasOwn(state.assignments, reservationId) ||
          (binding && state.assignments[reservationId].binding !== binding)
        ) {
          return { next: null, result: false };
        }
        const assignments = { ...state.assignments };

        delete assignments[reservationId];

        // Provider holds have already been debited. Only unused funds are released.
        return { next: { ...state, assignments }, result: true };
      });
    } catch (error) {
      report("settle", error);

      return false;
    }
  }

  return { reserveSpend, settleSpend, readSpendStatus, allocateAssignment, releaseAssignment };
}
