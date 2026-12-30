import "server-only";

import type { JevTypingDeps } from "./handler";

import { auth } from "@clerk/nextjs/server";
import { after } from "next/server";

import { GateCache } from "./gate-cache";

import { readLabProfileId } from "@/lib/admin/lab-access";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";
import { createLogger } from "@/lib/logger";
import { recordGatewayCallUsage } from "@/lib/usage/record-gateway-call";

const logger = createLogger("lib/experiments/jev-typing/server-deps");

/** One gate cache for both experiment routes in this server instance. */
const gateCache = new GateCache();

/** Real I/O for the Jev typing experiment routes (COA-924). */
export function jevTypingServerDeps(route: string): JevTypingDeps {
  return {
    clerkUserId: async () => (await auth()).userId,
    readLabProfileId,
    requirePlanBudget,
    gateCache,
    afterResponse: (task) => after(task),
    recordUsage: async ({ ownerId, decision, operation }) => {
      try {
        await recordGatewayCallUsage({
          surface: "other",
          ownerId,
          modelId: decision.modelId,
          usage: decision.usage
            ? {
                inputTokens: decision.usage.inputTokens,
                outputTokens: decision.usage.outputTokens,
                totalTokens: decision.usage.totalTokens,
                inputTokenDetails: {
                  noCacheTokens: undefined,
                  cacheReadTokens: undefined,
                  cacheWriteTokens: undefined,
                },
                outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
              }
            : undefined,
          providerMetadata: decision.providerMetadata,
          operation,
          route,
        });
      } catch (error) {
        logger.warn("recordUsage", error instanceof Error ? error.message : String(error));
      }
    },
  };
}
