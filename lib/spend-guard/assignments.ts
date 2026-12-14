import "server-only";

import type { SubagentSpendReservationPort } from "@/lib/llm/subagents/orchestrator/spend-reservation";
import type { SpendGuard } from "./guard";

import { createHash } from "node:crypto";

import { modelMicrosPerToken, worstCaseMicros } from "./estimate";
import { MICROS_PER_USD, SPEND_POLICY } from "./policy";

import { spendGuard } from "./index";

/** An opaque handle alone cannot authorize another goal, model or account. */
export function assignmentBinding(goalId: string, modelId: string): string {
  return createHash("sha256")
    .update(JSON.stringify([goalId, modelId]))
    .digest("hex");
}

export function assignmentReservations(
  ownerId: string,
  guard: SpendGuard = spendGuard
): SubagentSpendReservationPort {
  return {
    async reserve(request) {
      const { modelId, goalId, estimatedInputTokens, maxOutputTokensPerStep } = request;

      try {
        const cold = Math.ceil(estimatedInputTokens * modelMicrosPerToken(modelId).input);
        const ceiling = Math.ceil(
          Math.max(
            request.ceilingUsd * MICROS_PER_USD,
            worstCaseMicros({
              modelId,
              inputTokens: estimatedInputTokens,
              maxOutputTokens: maxOutputTokensPerStep,
            })
          ) * SPEND_POLICY.reserveMargin
        );
        const reservationId = await guard.allocateAssignment(
          ownerId,
          assignmentBinding(goalId, modelId),
          ceiling,
          cold
        );

        if (!reservationId) {
          return {
            ok: false,
            error:
              cold > SPEND_POLICY.paceMicrosPerSecond
                ? "The uncached input exceeds the per-second limit. Reduce the assignment context."
                : "This assignment cannot fit the available account budget. Nothing was queued.",
          };
        }

        return { ok: true, reservationId, reservedUsd: ceiling / MICROS_PER_USD };
      } catch {
        return { ok: false, error: "Could not verify the spending allowance. Nothing was queued." };
      }
    },
    async release(reservationId) {
      await guard.releaseAssignment(ownerId, reservationId);
    },
  };
}
