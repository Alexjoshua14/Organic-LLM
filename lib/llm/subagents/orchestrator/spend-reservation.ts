/**
 * Port for the spend limiter (COA-902). This module holds no balance and enforces no rate. Without
 * an implementation, dispatch keeps its turn ledger, plan gate and per-run ceiling, and reports
 * the reservation as unavailable.
 *
 * The limiter reconciles actual usage when the run executes: the queued assignment carries
 * `reservationId` (`payload.subagentRun.reservationId`).
 */
export type SubagentSpendRequest = {
  /** Stable per assignment. */
  goalId: string;
  modelId: string;
  estimatedInputTokens: number;
  maxOutputTokensPerStep: number;
  /** First call with a cold cache. */
  estimatedColdCostUsd: number;
  /** What to hold: the run's ceiling, or a full first step if that is larger. */
  ceilingUsd: number;
};

export type SubagentSpendReservationPort = {
  reserve(
    request: SubagentSpendRequest
  ): Promise<
    { ok: true; reservationId: string; reservedUsd: number } | { ok: false; error: string }
  >;
  /** Called only when the assignment was never queued. */
  release(reservationId: string): Promise<void>;
};

export type SubagentSpendReservationReport =
  | { status: "unavailable" | "would_reserve"; ceilingUsd: number }
  | { status: "refused"; ceilingUsd: number }
  | { status: "reserved"; ceilingUsd: number; reservationId: string; reservedUsd: number };
