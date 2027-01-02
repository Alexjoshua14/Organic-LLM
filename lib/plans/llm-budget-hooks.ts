import "server-only";

import type { UsageSurface } from "@/lib/usage/surfaces";
import type { LanguageModel, LanguageModelUsage } from "ai";
import type { PlanBudgetSnapshot } from "@/lib/plans/plan-tags";

import { auth } from "@clerk/nextjs/server";

import { getPlanBudgetForUser } from "@/lib/plans/plan-budget";
import { recordGatewayCallUsage } from "@/lib/usage/record-gateway-call";
import { getSupabaseUserId } from "@/data/supabase/profiles";
import { spendGuard, isSpendLimitStopError, type SpendGuard } from "@/lib/spend-guard";
import { meterProviderModel, meterDecisionModel } from "@/lib/spend-guard/model";

type BudgetHookInput = {
  surface?: UsageSurface;
  ownerId: string;
  clerkUserId?: string;
  modelId: string;
  operation: string;
  assignment?: { reservationId: string; binding: string };
  route?: string;
};
type StepUsage = { usage: LanguageModelUsage; providerMetadata?: unknown };
type BudgetHookDeps = {
  read(input: { ownerId: string; clerkUserId?: string }): Promise<PlanBudgetSnapshot>;
  record(input: BudgetHookInput & StepUsage): Promise<void>;
  spend?: SpendGuard;
};

/**
 * A turn stopped by its plan budget, before the next model step. This is policy, not a fault:
 * streams end at once, keep what was generated, and show the budget copy instead of a generic
 * failure. The message is what the client maps to copy (`lib/chat/error-messages.ts`).
 */
export class PlanBudgetStopError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PlanBudgetStopError";
  }
}

export function isPlanBudgetStopError(error: unknown): error is Error {
  return error instanceof PlanBudgetStopError || isSpendLimitStopError(error);
}

/** Direct providers report a bare model slug; the price registry uses provider/model IDs. */
export function budgetModelId(model: LanguageModel): string {
  if (typeof model === "string") return model;

  return model.modelId.includes("/")
    ? model.modelId
    : `${model.provider.split(".")[0]}/${model.modelId}`;
}

/** Check again before every model step, after awaiting the previous step's ledger entry. */
export function createLlmBudgetHooks(
  input: BudgetHookInput,
  deps: BudgetHookDeps = {
    read: getPlanBudgetForUser,
    record: recordGatewayCallUsage,
    spend: spendGuard,
  }
) {
  let ledgerFailure: Error | null = null;

  function metered(model: LanguageModel) {
    return deps.spend ? meterProviderModel(model, deps.spend, input) : model;
  }

  const hooks = {
    prepareStep: async (options?: { model?: LanguageModel }) => {
      // SDK 7 awaits notification callbacks but swallows their errors. Retain the failure
      // and throw from prepareStep, which is part of the generation control flow.
      if (ledgerFailure) throw ledgerFailure;
      const budget = await deps.read(input);

      if (!budget.canDispatch)
        throw new PlanBudgetStopError(
          JSON.stringify({
            error: budget.holdReason,
            status: budget.status === "unavailable" ? 503 : 429,
            code: budget.status === "unavailable" ? "plan_unavailable" : "plan_limit",
            resetAt: budget.cycleEnd,
            resetsRemaining: budget.resetsRemaining,
          })
        );

      // Meter at provider dispatch. By then the SDK has expanded the tool schemas,
      // trimmed messages, selected the output cap and decided whether to retry.
      return options?.model && deps.spend ? { model: metered(options.model) } : {};
    },
    onStepFinish: async (step: StepUsage) => {
      try {
        const { modelId, operation, route, ownerId, surface } = input;

        await deps.record({
          ownerId,
          modelId,
          operation,
          ...(route ? { route } : {}),
          ...(surface ? { surface } : {}),
          usage: step.usage,
          providerMetadata: step.providerMetadata,
        });
      } catch {
        ledgerFailure = new PlanBudgetStopError(
          "Usage ledger unavailable; further model steps are paused"
        );
        throw ledgerFailure;
      }
    },
  };

  // generateObject and decide have no prepareStep. Their callers await the initial
  // plan check, then wrap the provider without exposing these helpers to the SDK.
  const spend = {
    model: metered,
    object: (model: LanguageModel) => ({ model: metered(model), onStepFinish: hooks.onStepFinish }),
    decision: (options?: { recordedByCaller: boolean }) => {
      const model = meterDecisionModel(input.modelId, deps.spend ?? spendGuard, input);

      if (options?.recordedByCaller) return model;

      const withLedger: typeof model = {
        ...model,
        async doDecide(call) {
          const result = await model.doDecide(call);

          await hooks.onStepFinish({
            providerMetadata: result.providerMetadata,
            usage: {
              inputTokens: result.usage?.inputTokens,
              outputTokens: result.usage?.outputTokens,
              totalTokens:
                result.usage?.inputTokens != null && result.usage.outputTokens != null
                  ? result.usage.inputTokens + result.usage.outputTokens
                  : undefined,
              inputTokenDetails: {
                noCacheTokens: undefined,
                cacheReadTokens: undefined,
                cacheWriteTokens: undefined,
              },
              outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
            },
          });

          return result;
        },
      };

      return withLedger;
    },
  };

  return Object.defineProperty(hooks, "spend", { value: spend }) as typeof hooks & {
    readonly spend: typeof spend;
  };
}

/**
 * Background work that already knows the Supabase profile id. Does not call `auth()`.
 * Awaits the initial budget check because `generateObject` has no `prepareStep` hook.
 */
export async function createOwnerLlmBudgetHooks(input: BudgetHookInput) {
  const hooks = createLlmBudgetHooks(input);

  await hooks.prepareStep();

  return hooks;
}

/** For server actions/helpers: resolve identity from the request, never from action arguments. */
export async function createAuthenticatedLlmBudgetHooks(
  input: Omit<BudgetHookInput, "ownerId" | "clerkUserId">
) {
  const { userId } = await auth();

  if (!userId) throw new Error("Unauthorized");
  const profile = await getSupabaseUserId(userId);

  if (!profile.data || profile.error) throw new Error("User not found");
  const hooks = createLlmBudgetHooks({ ...input, ownerId: profile.data, clerkUserId: userId });

  // generateObject has no prepareStep hook. This initial check protects both SDK APIs.
  await hooks.prepareStep();

  return hooks;
}
