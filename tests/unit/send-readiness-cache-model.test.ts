import type { ModelCost } from "@/lib/rate-limit/llm-cost";

import { describe, expect, test } from "bun:test";

import {
  cacheStateFor,
  COA_539_IDLE_COMPACTION_MS,
  contextSendCostUsd,
  planCompaction,
  planSend,
} from "@/lib/experiments/send-readiness/cache-model";

const HAIKU = "anthropic/claude-haiku-5.5";
const SONNET = "anthropic/claude-sonnet-5.5";
const OPUS = "anthropic/claude-opus-5.5";
const ARGON = "google/gemini-4-argon";
const COSTS: Record<string, ModelCost> = {
  [HAIKU]: { inputPerMillion: 0.8, outputPerMillion: 4, cachedInputPerMillion: 0.08 },
  [SONNET]: { inputPerMillion: 3, outputPerMillion: 15, cachedInputPerMillion: 0.3 },
  [OPUS]: { inputPerMillion: 4, outputPerMillion: 20, cachedInputPerMillion: 0.2 },
  [ARGON]: { inputPerMillion: 2, outputPerMillion: 10, cachedInputPerMillion: 0.1 },
  "x/no-cache": { inputPerMillion: 1, outputPerMillion: 1 },
};
const costOf = (id: string) => COSTS[id]!;
const TTL = { anthropic: 300_000, google: 300_000, openai: 300_000, x: 300_000 };
const scenario = (lastModelId: string | null, ago: number | null) => ({
  lastModelId,
  lastSendAt: ago == null ? null : 1_000_000 - ago,
  now: 1_000_000,
  ttlMs: TTL,
});

describe("cacheStateFor", () => {
  test("warm only for the same model inside the TTL", () => {
    expect(cacheStateFor(SONNET, scenario(SONNET, 60_000), costOf(SONNET))).toEqual({
      kind: "warm",
      expiresInMs: 240_000,
    });
    expect(cacheStateFor(SONNET, scenario(SONNET, 400_000), costOf(SONNET))).toEqual({
      kind: "cold",
      reason: "expired",
    });
    expect(cacheStateFor(SONNET, scenario(HAIKU, 1_000), costOf(SONNET))).toEqual({
      kind: "cold",
      reason: "switch",
    });
    expect(cacheStateFor(SONNET, scenario(null, null), costOf(SONNET))).toEqual({
      kind: "cold",
      reason: "first-send",
    });
  });

  test("a model with no cached price has no cache", () => {
    expect(cacheStateFor("x/no-cache", scenario("x/no-cache", 1), costOf("x/no-cache"))).toEqual({
      kind: "none",
    });
  });
});

describe("contextSendCostUsd", () => {
  test("warm reads at the cached rate, cold Anthropic pays the write premium", () => {
    expect(contextSendCostUsd(SONNET, 1_000_000, { kind: "warm", expiresInMs: 1 }, costOf(SONNET))).toBeCloseTo(0.3);
    expect(
      contextSendCostUsd(SONNET, 1_000_000, { kind: "cold", reason: "expired" }, costOf(SONNET))
    ).toBeCloseTo(3.75);
    expect(
      contextSendCostUsd(ARGON, 1_000_000, { kind: "cold", reason: "expired" }, costOf(ARGON))
    ).toBeCloseTo(2);
  });
});

describe("planSend", () => {
  const base = { contextTokens: 50_000, costOf };

  test("sticky keeps a warm incumbent over a cold sideways switch", () => {
    const plan = planSend({ ...base, autoPickId: ARGON, scenario: scenario(SONNET, 60_000), sticky: true });

    expect(plan.chosen.modelId).toBe(SONNET);
    expect(plan.reason).toBe("stay-warm");
    expect(plan.stuck).toBe(true);
    expect(plan.switchPenaltyUsd).toBeGreaterThan(0);
  });

  test("an upgrade wins even against a warm cache", () => {
    const plan = planSend({ ...base, autoPickId: OPUS, scenario: scenario(SONNET, 60_000), sticky: true });

    expect(plan.chosen.modelId).toBe(OPUS);
    expect(plan.reason).toBe("upgrade");
  });

  test("an expired incumbent loses to a cheaper pick", () => {
    const plan = planSend({ ...base, autoPickId: HAIKU, scenario: scenario(SONNET, 400_000), sticky: true });

    expect(plan.chosen.modelId).toBe(HAIKU);
    expect(plan.reason).toBe("cheaper-cold");
  });

  test("without stickiness Auto's pick always goes", () => {
    const plan = planSend({ ...base, autoPickId: ARGON, scenario: scenario(SONNET, 60_000), sticky: false });

    expect(plan.chosen.modelId).toBe(ARGON);
    expect(plan.reason).toBe("auto");
  });
});

describe("planCompaction", () => {
  const args = { thresholdTokens: 30_000, summaryTokens: 2_000, horizonTurns: 5, idleMs: null };
  const send = (ago: number, contextTokens: number) =>
    planSend({ autoPickId: SONNET, contextTokens, scenario: scenario(SONNET, ago), sticky: true, costOf })
      .chosen;

  test("a long, cold history pays to compact", () => {
    const plan = planCompaction({ ...args, chosen: send(400_000, 120_000), contextTokens: 120_000, cost: costOf(SONNET) });

    expect(plan.candidate).toBe(true);
    expect(plan.pays).toBe(true);
    expect(plan.savingsUsd).toBeCloseTo(plan.keepUsd - plan.compactUsd);
  });

  test("a warm cache is never a candidate", () => {
    const plan = planCompaction({ ...args, chosen: send(60_000, 120_000), contextTokens: 120_000, cost: costOf(SONNET) });

    expect(plan.candidate).toBe(false);
    expect(plan.pays).toBe(false);
  });

  test("below the threshold is not a candidate", () => {
    const plan = planCompaction({ ...args, chosen: send(400_000, 10_000), contextTokens: 10_000, cost: costOf(SONNET) });

    expect(plan.candidate).toBe(false);
  });

  test("a one-send horizon does not pay: the summary costs more than it saves", () => {
    const plan = planCompaction({
      ...args,
      horizonTurns: 1,
      chosen: send(400_000, 40_000),
      contextTokens: 40_000,
      cost: costOf(SONNET),
    });

    expect(plan.candidate).toBe(true);
    expect(plan.pays).toBe(false);
  });

  test("reports PR #226's idle rule alongside", () => {
    const chosen = send(400_000, 40_000);

    expect(
      planCompaction({ ...args, chosen, contextTokens: 40_000, cost: costOf(SONNET), idleMs: COA_539_IDLE_COMPACTION_MS + 1 })
        .coa539WouldCompact
    ).toBe(true);
    expect(
      planCompaction({ ...args, chosen, contextTokens: 40_000, cost: costOf(SONNET), idleMs: 60_000 }).coa539WouldCompact
    ).toBe(false);
  });
});
