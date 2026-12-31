import "server-only";

import type { SplitGenerate } from "./split";

import { JEV_STAGE_SPLIT_MODEL } from "./constants";
import { createSplitGenerate } from "./split-model";

import { createLlmBudgetHooks } from "@/lib/plans/llm-budget-hooks";
import { gatewayAttribution } from "@/lib/usage/gateway-attribution";

const OPERATION = "jev-stage.split";

/** The splitter call for a signed-in turn: ZDR, checked against the plan and recorded as spend. */
export function createLiveSplitGenerate(identity: {
  ownerId: string;
  clerkUserId: string;
}): SplitGenerate {
  return createSplitGenerate({
    budget: createLlmBudgetHooks({
      ...identity,
      modelId: JEV_STAGE_SPLIT_MODEL,
      operation: OPERATION,
      route: "/api/prototypes/jev-stage",
    }),
    attribution: gatewayAttribution({ userId: identity.ownerId, operation: OPERATION }),
  });
}
