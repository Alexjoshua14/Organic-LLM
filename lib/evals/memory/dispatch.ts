import type { LanguageModelUsage } from "ai";
import type { DreamGroup } from "@/lib/memory/dream/discovery";
import type { MemoryEvalUsage } from "./types";

import { hasVerifiedGatewayRoute } from "./zdr";
import {
  LIBRARIAN_MODEL,
  packet,
  QUESTIONS,
  readAssessment,
  ReviewUnavailable,
  type Reviewers,
} from "./reviewers";

import { jevRouterCallConfig } from "@/lib/llm/subagents/orchestrator/router-zdr";
import { computeUsageCostUsd } from "@/lib/rate-limit/llm-cost";
import { readGatewayBilledCostUsd } from "@/lib/usage/gateway-attribution";

type Stage = "screen" | "librarian";
type Result = { usage: LanguageModelUsage; providerMetadata?: unknown; read: () => unknown };
export type Dispatch = {
  authorize(modelId: string): Promise<(result: Result) => Promise<void>>;
  request(input: {
    stage: Stage;
    modelId: string;
    evidence: string;
    signal: AbortSignal;
    providerOptions: { gateway: { zeroDataRetention: true; only: string[] } };
  }): Promise<Result>;
  retryable(error: unknown): boolean;
};

function screenResult(value: unknown) {
  const answers = value as Record<string, { type?: string; probability?: number }> | null;
  let max = 0;

  for (const key of Object.keys(QUESTIONS)) {
    const answer = answers?.[key];
    const p = answer?.probability;

    if (answer?.type !== "boolean" || p === undefined || !Number.isFinite(p) || p < 0 || p > 1) {
      // Explicit refusal or an absent answer is never a negative vote.
      return { review: true, reason: "Jev abstained, forwarded for review" };
    }
    max = Math.max(max, p);
  }

  return {
    review: max >= 0.2,
    reason: "Highest Jev review signal " + max.toFixed(3) + " (threshold 0.2)",
  };
}

function recordCost(modelId: string, result: Result, totals: MemoryEvalUsage) {
  const { usage, providerMetadata } = result;
  const billed = readGatewayBilledCostUsd(providerMetadata);

  totals.inputTokens += usage.inputTokens ?? 0;
  totals.outputTokens += usage.outputTokens ?? 0;
  if (billed !== undefined) totals.billedUsd += billed;
  else if (
    usage.inputTokens !== undefined &&
    (usage.outputTokens !== undefined || modelId === jevRouterCallConfig().model)
  ) {
    totals.estimatedUsd += computeUsageCostUsd(modelId, usage);
  } else totals.unpricedCalls++;
}

/** A failed policy check stops the whole run. A transient failure gets one fresh authorization. */
export function meteredReviewers(deps: Dispatch): Reviewers {
  let stopped: ReviewUnavailable | undefined;

  async function request(
    stage: Stage,
    group: DreamGroup,
    usage: MemoryEvalUsage,
    signal: AbortSignal
  ) {
    const isJev = stage === "screen";
    const provider = isJev ? "typesafe-ai" : "anthropic";
    const modelId = isJev ? jevRouterCallConfig().model : LIBRARIAN_MODEL;

    for (let attempt = 0; attempt < 2; attempt++) {
      if (stopped) throw stopped;
      signal.throwIfAborted();
      let settle;

      try {
        settle = await deps.authorize(modelId);
      } catch {
        stopped = new ReviewUnavailable("Budget or access denied");
        throw stopped;
      }
      if (stopped) throw stopped;
      signal.throwIfAborted();
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(isJev ? 5_000 : 15_000)]);

      usage[isJev ? "screenCalls" : "librarianCalls"]++;
      if (attempt) usage.retries++;
      let result: Result;

      try {
        result = await deps.request({
          stage,
          modelId,
          evidence: packet(group),
          signal: timeout,
          providerOptions: { gateway: { zeroDataRetention: true, only: [provider] } },
        });
      } catch (error) {
        usage.unpricedCalls++;
        if (!attempt && !timeout.aborted && deps.retryable(error)) continue;
        throw new ReviewUnavailable("Model unavailable");
      }

      recordCost(modelId, result, usage);
      if (hasVerifiedGatewayRoute(result.providerMetadata, provider, modelId)) {
        usage.verifiedCalls++;
      } else {
        usage.unverifiedCalls++;
        stopped = new ReviewUnavailable("Unverified provider or ZDR");
      }
      // Even a late or untrusted result may have incurred cost.
      try {
        await settle(result);
      } catch {
        stopped = new ReviewUnavailable("Ledger unavailable");
      }
      if (stopped) throw stopped;
      timeout.throwIfAborted();

      return result.read();
    }
    throw new ReviewUnavailable("Model unavailable");
  }

  return {
    screen: async (group, usage, signal) =>
      screenResult(await request("screen", group, usage, signal)),
    review: async (group, usage, signal) =>
      readAssessment(group, await request("librarian", group, usage, signal)),
  };
}
