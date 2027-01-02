/**
 * Per-account spend protection limits (COA-902). Amounts are micro-dollars (µ$), so one µ$ per
 * token is exactly $1 per million tokens and the price table converts without rounding.
 *
 * Three limits apply together, on top of the weekly plan budget (`lib/plans/plan-budget.ts`):
 * - a $5 bucket that refills at $0.50 an hour (burst room, then a steady hourly rate);
 * - a separate $5 cap on everything charged in any rolling five hours;
 * - a $0.25 a second pace on cold-cache input, so parallel fan-out is spread out in time.
 *
 * The owner approved these values on Dec 13, 2026 (COA-902). Change them only with the owner.
 */
export const MICROS_PER_USD = 1_000_000;

export const SPEND_POLICY = {
  bucketCapacityMicros: 5 * MICROS_PER_USD,
  bucketRefillMicrosPerHour: 0.5 * MICROS_PER_USD,
  rollingWindowMs: 5 * 60 * 60 * 1000,
  rollingCapMicros: 5 * MICROS_PER_USD,
  /** Window slots are one minute wide, so at most 301 slots are stored per account. */
  rollingSlotMs: 60 * 1000,
  paceMicrosPerSecond: 0.25 * MICROS_PER_USD,
  /** Bound the one-second admission history, including very cheap calls. */
  maxPaceEntries: 128,
  /**
   * A hold that is never settled (the process died, a stream was aborted) stays charged at its
   * worst case. The record is dropped after this long so state stays small.
   */
  holdTtlMs: 15 * 60 * 1000,
  /** More concurrent holds than this means something is leaking; refuse rather than grow. */
  maxOpenHolds: 64,
  /** Margin on every reservation for price-table drift and Gateway rounding. */
  reserveMargin: 1.1,
} as const;

export type SpendPolicy = { readonly [K in keyof typeof SPEND_POLICY]: number };

/** Output budget assumed for a call that does not say its own cap. */
export const DEFAULT_OUTPUT_RESERVE_TOKENS = 8_192;
/** A clamped step still gets at least this much output, or it is refused instead. */
export const MIN_CLAMPED_OUTPUT_TOKENS = 1_024;
