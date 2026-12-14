import "server-only";

import { createSpendGuard, type SpendGuard } from "./guard";
import { redisSpendStore } from "./redis-store";

import { createLogger } from "@/lib/logger";

export * from "./errors";
export * from "./policy";
export { estimateInputTokens, modelMicrosPerToken, worstCaseMicros } from "./estimate";
export type { SpendGuard, SpendStatus } from "./guard";

const logger = createLogger("lib/spend-guard");

export const spendGuard: SpendGuard = createSpendGuard({
  store: redisSpendStore,
  onStoreFailure: (operation, error) =>
    logger.error(operation, "Spend guard store unavailable", {
      errorName: error instanceof Error ? error.name : typeof error,
    }),
});

/** Smallest spend a route checks for before streaming: one cent, one lease. */
export const ROUTE_PROBE_MICROS = 10_000;
