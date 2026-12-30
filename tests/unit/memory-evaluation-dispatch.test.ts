import { describe, expect, test } from "bun:test";

import { meteredReviewers, type Dispatch } from "@/lib/evals/memory/dispatch";
import { LIBRARIAN_MODEL, reviewGroup } from "@/lib/evals/memory/reviewers";
import { emptyUsage } from "@/lib/evals/memory/score";
import { hasVerifiedGatewayRoute } from "@/lib/evals/memory/zdr";
import { JEV_GATEWAY_MODEL_ID } from "@/lib/llm/subagents/orchestrator/router-zdr";
import { discoverChangedGroups } from "@/lib/memory/dream/discovery";
import { FIXTURE_OWNER, fictionalHistories, REVIEW_AT } from "@/test-data/memory-dream";

function sample(id = "atlas-reports") {
  const fixture = fictionalHistories().find((f) => f.id === id)!;
  return discoverChangedGroups({
    ownerId: FIXTURE_OWNER,
    memories: fixture.rows,
    changedIds: fixture.changedIds,
    enabled: true,
    asOf: REVIEW_AT,
  }).groups[0]!;
}

function confirmation(provider: string, enabled: unknown = true) {
  return {
    gateway: {
      enabledZeroDataRetention: enabled,
      routing: { finalProvider: provider },
      cost: "0.01",
    },
  };
}

function answer(probability: number) {
  return { type: "boolean", probability };
}

function fixture() {
  const calls: Parameters<Dispatch["request"]>[0][] = [];
  const authorized: string[] = [];
  const settled: string[] = [];
  const reads: string[] = [];
  const transient = new Error("Transient provider failure");
  const controller = new AbortController();
  const usage = emptyUsage();
  const deps: Dispatch = {
    async authorize(id) {
      authorized.push(id);
      return async () => {
        settled.push(id);
      };
    },
    async request(input) {
      calls.push(input);
      return {
        usage: {
          inputTokens: 1000,
          outputTokens: 10,
          totalTokens: 1010,
          inputTokenDetails: {
            noCacheTokens: undefined,
            cacheReadTokens: undefined,
            cacheWriteTokens: undefined,
          },
          outputTokenDetails: { textTokens: undefined, reasoningTokens: undefined },
        },
        providerMetadata: confirmation(input.stage === "screen" ? "typesafe-ai" : "anthropic"),
        read() {
          reads.push(input.stage);
          if (input.stage === "screen")
            return { relationship: answer(0.8), conflict: answer(0.1), unclear: answer(0.1) };
          return { type: "duplicate", memoryIds: ["a", "b"] };
        },
      };
    },
    retryable: (error) => error === transient,
  };

  const reviewers = meteredReviewers(deps);

  return {
    calls,
    authorized,
    settled,
    reads,
    usage,
    deps,
    transient,
    controller,
    run: (group = sample()) => reviewGroup("jev", group, usage, reviewers, controller.signal),
  };
}

describe("Synthetic-only metered review dispatch", () => {
  test("pinned ZDR requests preserve original evidence, account for both stages and supply no answer key or actor", async () => {
    const f = fixture();
    const result = await f.run();

    expect(result.proposal?.type).toBe("duplicate");
    expect(f.authorized).toEqual([JEV_GATEWAY_MODEL_ID, LIBRARIAN_MODEL]);
    expect(f.settled).toEqual(f.authorized);
    expect(f.calls.map(({ providerOptions }) => providerOptions.gateway)).toEqual([
      { only: ["typesafe-ai"], zeroDataRetention: true },
      { only: ["anthropic"], zeroDataRetention: true },
    ]);
    expect(f.calls[0]!.evidence).toBe(f.calls[1]!.evidence);
    const evidence = JSON.parse(f.calls[0]!.evidence);

    expect(evidence.asOf).toBe(REVIEW_AT);
    expect(evidence.records.map((r: { id: string }) => r.id)).toEqual(["a", "b"]);
    expect(evidence.records[0].scope).toBe("Atlas");
    expect(evidence.records[0].source.messageId).toBe("turn-a");
    expect(f.calls[0]!.evidence).not.toMatch(
      /expected|duplicate|fictional-owner|clerkUserId|sbUserId/
    );
    expect(f.usage).toMatchObject({
      verifiedCalls: 2,
      unverifiedCalls: 0,
      billedUsd: 0.02,
      estimatedUsd: 0,
      unpricedCalls: 0,
      screenCalls: 1,
      librarianCalls: 1,
      inputTokens: 2000,
      outputTokens: 20,
    });
  });

  test("only a complete low-risk negative skips review, including no skip on refusal or nonfinite scores", async () => {
    for (const probability of [0.05, 0.2, NaN, 2, -1, undefined]) {
      const f = fixture();
      const request = f.deps.request;

      f.deps.request = async (input) => {
        const packet = await request(input);

        if (input.stage === "screen")
          packet.read = () => ({
            relationship: answer(0.05),
            conflict: answer(0.1),
            unclear: probability === undefined ? { type: "refusal" } : answer(probability),
          });

        return packet;
      };
      expect((await f.run()).route).toBe(probability === 0.05 ? "skip" : "review");
      expect(f.usage.librarianCalls).toBe(probability === 0.05 ? 0 : 1);
    }
  });

  test("expiration, references and competing explicit attributes bypass the cheap screen", async () => {
    for (const id of ["office-hours", "launch-exception", "weekday-drinks"]) {
      const f = fixture();
      const group = sample(id);
      const request = f.deps.request;

      f.deps.request = async (input) => ({
        ...(await request(input)),
        read: () => ({ type: "none", memoryIds: group.rows.map((row) => row.id) }),
      });
      expect((await f.run(group)).route).toBe("mandatory");
      expect(f.authorized).toEqual([LIBRARIAN_MODEL]);
      expect(f.usage.screenCalls).toBe(0);
    }
  });

  test("reject absent, string, false or mismatched routing claims before reading either response and stop future dispatch", async () => {
    for (const metadata of [
      null,
      {},
      confirmation("other"),
      confirmation("typesafe-ai", false),
      confirmation("typesafe-ai", "true"),
    ]) {
      expect(hasVerifiedGatewayRoute(metadata, "typesafe-ai")).toBe(false);
      const f = fixture();
      const request = f.deps.request;

      f.deps.request = async (input) => ({ ...(await request(input)), providerMetadata: metadata });
      for (let i = 0; i < 2; i++)
        expect(await f.run()).toMatchObject({
          route: "unavailable",
          proposal: null,
          reason: "Unverified provider or ZDR",
        });
      expect(f.calls).toHaveLength(1);
      expect(f.reads).toHaveLength(0);
      expect(f.usage.unverifiedCalls).toBe(1);
      expect(f.settled).toEqual([JEV_GATEWAY_MODEL_ID]);
      expect(f.usage.estimatedUsd + f.usage.billedUsd).toBeGreaterThan(0);
    }
    const f = fixture();
    const request = f.deps.request;

    f.deps.request = async (input) => ({
      ...(await request(input)),
      providerMetadata: confirmation("typesafe-ai"),
    });
    expect((await f.run()).route).toBe("unavailable");
    expect(f.reads).toEqual(["screen"]);
    expect(f.usage.billedUsd).toBe(0.02);
  });

  test("a reported mixed fallback or an unverified credential invalidates a successful final route", () => {
    function accepts(providerAttempts: unknown, originalModelId = JEV_GATEWAY_MODEL_ID) {
      const routing = {
        finalProvider: "typesafe-ai",
        originalModelId,
        modelAttempts: [{ providerAttempts }],
      };

      return hasVerifiedGatewayRoute(
        { gateway: { enabledZeroDataRetention: true, routing } },
        "typesafe-ai",
        JEV_GATEWAY_MODEL_ID
      );
    }
    const trusted = { provider: "typesafe-ai", credentialType: "system" };

    expect(accepts([trusted])).toBe(true);
    expect(accepts([{ provider: "other", success: false }, trusted])).toBe(false);
    expect(accepts([{ ...trusted, credentialType: "byok" }])).toBe(false);
    expect(accepts([trusted], "unrequested")).toBe(false);
    expect(accepts([])).toBe(false);
    expect(accepts(null)).toBe(false);
  });

  test("one transient retry gets a new access check, failures are neither free nor an infinite retry loop", async () => {
    for (const recover of [true, false]) {
      const f = fixture();
      const request = f.deps.request;
      let attempts = 0;

      f.deps.request = async (input) => {
        if (++attempts === 1 || !recover) throw f.transient;
        return request(input);
      };

      expect((await f.run()).route).toBe(recover ? "review" : "unavailable");
      expect(f.authorized.slice(0, 2)).toEqual([JEV_GATEWAY_MODEL_ID, JEV_GATEWAY_MODEL_ID]);
      expect(f.usage.retries).toBe(1);
      expect(f.usage.unpricedCalls).toBe(recover ? 1 : 2);
      expect(f.usage.screenCalls).toBe(2);
      expect(f.usage.librarianCalls).toBe(recover ? 1 : 0);
    }
  });

  test("revocation or an unavailable ledger stops the run before another model reads anything", async () => {
    for (const deny of ["authorization", "ledger"]) {
      const f = fixture();
      const authorize = f.deps.authorize;

      f.deps.authorize = async (modelId) => {
        if (deny === "ledger")
          return async () => {
            throw new Error("ledger-canary");
          };
        if (modelId === LIBRARIAN_MODEL) throw new Error("access-canary");
        return authorize(modelId);
      };
      for (let i = 0; i < 2; i++) {
        const result = await f.run();

        expect(result.route).toBe("unavailable");
        expect(result.reason).not.toContain("canary");
      }
      expect(f.calls).toHaveLength(1);
      expect(f.reads).toHaveLength(deny === "ledger" ? 0 : 1);
    }
  });

  test("late results settle their cost without entering shadow context", async () => {
    const f = fixture();
    const request = f.deps.request;

    f.deps.request = async (input) => {
      f.controller.abort();
      return request(input);
    };
    expect(await f.run()).toMatchObject({
      reason: "Cancelled",
      route: "unavailable",
      proposal: null,
    });
    expect(f.settled).toHaveLength(1);
    expect(f.reads).toHaveLength(0);
    expect((await f.run()).route).toBe("unavailable");
    expect(f.calls).toHaveLength(1);
  });
});
