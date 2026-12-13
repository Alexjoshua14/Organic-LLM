import { auth } from "@clerk/nextjs/server";
import { after } from "next/server";

import { readLabProfileId } from "@/lib/admin/lab-access";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";
import { GateCache } from "@/lib/experiments/jev-typing/gate-cache";
import { handleJevTyping } from "@/lib/experiments/jev-typing/handler";
import { createLogger } from "@/lib/logger";
import { recordGatewayCallUsage } from "@/lib/usage/record-gateway-call";

const logger = createLogger("app/api/sandbox/experiments/jev-typing/route.ts");

export const maxDuration = 10;

const gateCache = new GateCache();

/**
 * POST /api/sandbox/experiments/jev-typing
 *
 * Lab endpoint (COA-924): one Jev decision about a composer draft. ZDR forced; usage recorded
 * after the response so it stays off the latency path.
 */
export async function POST(req: Request) {
  return handleJevTyping(req, {
    clerkUserId: async () => (await auth()).userId,
    readLabProfileId,
    requirePlanBudget,
    gateCache,
    afterResponse: (task) => after(task),
    recordUsage: async ({ ownerId, decision }) => {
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
          operation: "experiments/jev-typing",
          route: "/api/sandbox/experiments/jev-typing",
        });
      } catch (error) {
        logger.warn("recordUsage", error instanceof Error ? error.message : String(error));
      }
    },
  });
}
