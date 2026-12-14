/**
 * Send readiness (COA-924, related COA-539): which model the next send should go to, what the
 * provider prompt cache will make it cost, and whether compacting first would pay. Pure; every
 * input is explicit so the dashboard can play scenarios.
 *
 * This is an estimate. Organic does not read the provider's cache state; it infers it from the
 * last send's model and age against a TTL per provider, which is unverified (COA-539 open
 * question) and therefore editable in the dashboard.
 */

import type { ModelCost } from "@/lib/rate-limit/llm-cost";

/** Starting TTLs per provider. Unverified: editable in the lab. */
export const DEFAULT_CACHE_TTL_MS: Record<string, number> = {
  anthropic: 5 * 60_000,
  openai: 5 * 60_000,
  google: 5 * 60_000,
};

/**
 * Cache-write premium on a cold send, per provider (Anthropic bills writes at 1.25× input).
 * Unverified for Gateway traffic; shown as an assumption.
 */
export const CACHE_WRITE_PREMIUM: Record<string, number> = { anthropic: 1.25 };

/** PR #226 (COA-539) compacts Arcadia history after this long away from a thread. */
export const COA_539_IDLE_COMPACTION_MS = 10 * 60 * 60 * 1000;

/**
 * Rough capability rank used for stickiness: switching *up* is a quality decision and wins;
 * switching sideways or down must also pay for the cold cache.
 */
const CAPABILITY_RANK: Record<string, number> = {
  "anthropic/claude-haiku-5.5": 0,
  "google/gemini-3.5-flash-lite": 0,
  "anthropic/claude-sonnet-5.5": 1,
  "google/gemini-4-argon": 1,
  "openai/gpt-6.2-astra": 1,
  "anthropic/claude-opus-5.5": 2,
};

export function providerOf(modelId: string): string {
  return modelId.split("/")[0] ?? modelId;
}

export function capabilityRank(modelId: string): number {
  return CAPABILITY_RANK[modelId] ?? 1;
}

export type CacheState =
  | { kind: "warm"; expiresInMs: number }
  | { kind: "cold"; reason: "first-send" | "switch" | "expired" }
  | { kind: "none" };

export type ThreadCacheScenario = {
  /** Model of the last send in this thread, or null for a new thread. */
  lastModelId: string | null;
  /** Client clock (ms) of the last send, or null. */
  lastSendAt: number | null;
  now: number;
  ttlMs: Record<string, number>;
};

/** Warm only when the same model was sent to within its provider's TTL and caching is priced. */
export function cacheStateFor(
  modelId: string,
  scenario: ThreadCacheScenario,
  cost: ModelCost
): CacheState {
  if (cost.cachedInputPerMillion == null) return { kind: "none" };
  if (scenario.lastModelId == null || scenario.lastSendAt == null) {
    return { kind: "cold", reason: "first-send" };
  }
  if (scenario.lastModelId !== modelId) return { kind: "cold", reason: "switch" };

  const ttl = scenario.ttlMs[providerOf(modelId)] ?? DEFAULT_CACHE_TTL_MS.anthropic;
  const left = scenario.lastSendAt + ttl - scenario.now;

  return left > 0 ? { kind: "warm", expiresInMs: left } : { kind: "cold", reason: "expired" };
}

/** Input cost of resending `contextTokens` of history to `modelId` in a given cache state. */
export function contextSendCostUsd(
  modelId: string,
  contextTokens: number,
  state: CacheState,
  cost: ModelCost
): number {
  const perToken =
    state.kind === "warm"
      ? (cost.cachedInputPerMillion ?? cost.inputPerMillion) / 1_000_000
      : state.kind === "cold"
        ? (cost.inputPerMillion * (CACHE_WRITE_PREMIUM[providerOf(modelId)] ?? 1)) / 1_000_000
        : cost.inputPerMillion / 1_000_000;

  return contextTokens * perToken;
}

export type SendCandidate = {
  modelId: string;
  state: CacheState;
  costUsd: number;
};

export type SendPlan = {
  /** What Auto would route to on its own. */
  autoPick: SendCandidate;
  /** The last model, when it differs from the pick. */
  incumbent: SendCandidate | null;
  chosen: SendCandidate;
  /** True when stickiness kept the incumbent over Auto's pick. */
  stuck: boolean;
  /** Extra input cost of taking the pick over the warm incumbent (0 when no incumbent). */
  switchPenaltyUsd: number;
  reason: "auto" | "upgrade" | "stay-warm" | "cheaper-cold";
};

/**
 * Auto's pick, made sticky: keep a warm incumbent unless the pick is a capability upgrade or is
 * cheaper even cold.
 */
export function planSend(args: {
  autoPickId: string;
  contextTokens: number;
  scenario: ThreadCacheScenario;
  sticky: boolean;
  costOf: (modelId: string) => ModelCost;
}): SendPlan {
  const candidate = (modelId: string): SendCandidate => {
    const cost = args.costOf(modelId);
    const state = cacheStateFor(modelId, args.scenario, cost);

    return {
      modelId,
      state,
      costUsd: contextSendCostUsd(modelId, args.contextTokens, state, cost),
    };
  };
  const autoPick = candidate(args.autoPickId);
  const last = args.scenario.lastModelId;
  const incumbent = last && last !== args.autoPickId ? candidate(last) : null;
  const switchPenaltyUsd = incumbent ? Math.max(0, autoPick.costUsd - incumbent.costUsd) : 0;

  if (!incumbent || !args.sticky) {
    return {
      autoPick,
      incumbent,
      chosen: autoPick,
      stuck: false,
      switchPenaltyUsd,
      reason: "auto",
    };
  }
  if (capabilityRank(args.autoPickId) > capabilityRank(incumbent.modelId)) {
    return {
      autoPick,
      incumbent,
      chosen: autoPick,
      stuck: false,
      switchPenaltyUsd,
      reason: "upgrade",
    };
  }
  if (incumbent.state.kind === "warm" && incumbent.costUsd < autoPick.costUsd) {
    return {
      autoPick,
      incumbent,
      chosen: incumbent,
      stuck: true,
      switchPenaltyUsd,
      reason: "stay-warm",
    };
  }

  return {
    autoPick,
    incumbent,
    chosen: autoPick,
    stuck: false,
    switchPenaltyUsd,
    reason: autoPick.costUsd <= incumbent.costUsd ? "cheaper-cold" : "auto",
  };
}

export type CompactionPlan = {
  /** Cold cache and enough context to be worth asking about. */
  candidate: boolean;
  /** Projected saving over the horizon outweighs the summary's cost. */
  pays: boolean;
  /** Input cost over the horizon without compacting: cold read now, cached reads after. */
  keepUsd: number;
  /** Summary (read once + write summary) plus the smaller context over the horizon. */
  compactUsd: number;
  savingsUsd: number;
  /** The compacted path's cached reads after the first send (part of `compactUsd`). */
  laterUsd: number;
  /** PR #226's rule for the same moment: away longer than 10 hours. */
  coa539WouldCompact: boolean;
};

/**
 * Should the history be compacted before this send? Only on a cold cache: a warm one makes the
 * history cheap to resend, so a summary would throw that away. Costs cover the next
 * `horizonTurns` sends on the chosen model; the summary runs on that model too (as the Arcadia
 * condenser does).
 */
export function planCompaction(args: {
  chosen: SendCandidate;
  contextTokens: number;
  thresholdTokens: number;
  summaryTokens: number;
  horizonTurns: number;
  idleMs: number | null;
  cost: ModelCost;
}): CompactionPlan {
  const { chosen, contextTokens, summaryTokens, horizonTurns, cost } = args;
  const coa539WouldCompact = args.idleMs != null && args.idleMs > COA_539_IDLE_COMPACTION_MS;
  const candidate = chosen.state.kind !== "warm" && contextTokens >= args.thresholdTokens;
  const later = Math.max(0, horizonTurns - 1);
  const cached = (cost.cachedInputPerMillion ?? cost.inputPerMillion) / 1_000_000;
  const keepUsd = chosen.costUsd + later * contextTokens * cached;
  const summaryUsd = chosen.costUsd + (summaryTokens * cost.outputPerMillion) / 1_000_000;
  const laterUsd = later * summaryTokens * cached;
  const compactUsd =
    summaryUsd + contextSendCostUsd(chosen.modelId, summaryTokens, chosen.state, cost) + laterUsd;
  const savingsUsd = keepUsd - compactUsd;

  return {
    candidate,
    pays: candidate && savingsUsd > 0,
    keepUsd,
    compactUsd,
    savingsUsd,
    laterUsd,
    coa539WouldCompact,
  };
}
