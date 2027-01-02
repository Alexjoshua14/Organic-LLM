import { describe, expect, mock, test } from "bun:test";
import { MockLanguageModelV4, convertArrayToReadableStream } from "ai/test";
import { APICallError } from "@ai-sdk/provider";
import { tool } from "@ai-sdk/provider-utils";
import { z } from "zod";

// Exercise the installed SDK without the global ai stubs used by legacy routes.
import { generateText } from "../../node_modules/ai/src/generate-text/generate-text";
import { streamText } from "../../node_modules/ai/src/generate-text/stream-text";
import { generateObject } from "../../node_modules/ai/src/generate-object/generate-object";
import { isStepCount } from "../../node_modules/ai/src/generate-text/stop-condition";
import { createLlmBudgetHooks } from "@/lib/plans/llm-budget-hooks";
import { evaluatePlanBudget } from "@/lib/plans/plan-tags";
import {
  subagentRunLimits,
  withSubagentCostLimits,
} from "@/lib/llm/subagents/worker/cost-limits";
import { models } from "@/lib/schemas/chat-models";
import { createMemorySpendStore, createSpendGuard } from "@/lib/spend-guard/guard";
import { meterDecisionModel, meterProviderModel } from "@/lib/spend-guard/model";
import { SPEND_POLICY, type SpendPolicy } from "@/lib/spend-guard/policy";

const input = { ownerId: "sample-user", modelId: "openai/gpt-6.2-astra", operation: "test" };
const usage = {
  inputTokens: { total: 120, noCache: 20, cacheRead: 100, cacheWrite: 0 },
  outputTokens: { total: 30, text: 20, reasoning: 10 },
};
const finished = {
  content: [{ type: "text" as const, text: "Answer" }],
  finishReason: { unified: "stop" as const, raw: "stop" },
  usage,
  warnings: [],
};

function fixture(policy: Partial<SpendPolicy> = {}, modelId = input.modelId) {
  const store = createMemorySpendStore();
  const spend = createSpendGuard({
    store,
    now: () => 100_000,
    sleep: async () => {},
    policy: { ...SPEND_POLICY, ...policy },
  });
  const record = mock(async () => {});
  const hooks = createLlmBudgetHooks(
    { ...input, modelId },
    {
      read: async () =>
        evaluatePlanBudget({
          plan: "free",
          source: "entitlements",
          cycle: { start: new Date("2026-10-05"), end: new Date("2026-10-12") },
          usedUsd: 0,
          resetsRemaining: 5,
        }),
      record,
      spend,
    }
  );
  return {
    spend,
    record,
    hooks,
    snapshot: async () => (await spend.readSpendStatus(input.ownerId)).snapshot,
  };
}

describe("account admission at the SDK provider boundary", () => {
  test("cold first, cached on settlement, exact output and no hold left", async () => {
    const { hooks, snapshot, record } = fixture();
    const model = new MockLanguageModelV4({ doGenerate: finished });
    const response = await generateText({
      model,
      prompt: "Answer",
      ...hooks,
      maxRetries: 0,
      maxOutputTokens: 200,
    });

    expect(response.text).toBe("Answer");
    expect(model.doGenerateCalls[0]?.maxOutputTokens).toBe(200);
    expect(record).toHaveBeenCalledTimes(1);
    expect(await snapshot()).toMatchObject({ rollingMicros: 1_400, heldMicros: 0 });
  });

  test("the same priced input is paced even after the gateway confirms a cache hit", async () => {
    const { hooks, snapshot } = fixture({ paceMicrosPerSecond: 20_000 });
    const model = new MockLanguageModelV4({
      doGenerate: {
        ...finished,
        providerMetadata: { gateway: { cost: "0.000021" } },
      },
    });
    const attempt = () => generateText({ model, prompt: "Answer", ...hooks, maxRetries: 0 });

    await attempt();
    await expect(attempt()).rejects.toThrow("spend_limit");
    expect(model.doGenerateCalls).toHaveLength(1);
    expect(await snapshot()).toMatchObject({ rollingMicros: 21, heldMicros: 0 });
  });

  test("tool schema overhead can refuse the call before the provider or tool runs", async () => {
    const { hooks, snapshot } = fixture({ paceMicrosPerSecond: 20_000 });
    const model = new MockLanguageModelV4({ doGenerate: finished });
    const execute = mock(async () => "must never run");

    await expect(
      generateText({
        ...hooks,
        model,
        prompt: "Hello",
        maxRetries: 0,
        tools: {
          lookup: tool({
            description: "evidence ".repeat(1500),
            inputSchema: z.object({}),
            execute,
          }),
        },
      })
    ).rejects.toThrow("too_large");
    expect(model.doGenerateCalls).toHaveLength(0);
    expect(execute).not.toHaveBeenCalled();
    expect((await snapshot()).heldMicros).toBe(0);
  });

  test("a worker cannot buy a second step after the first bill consumes its window", async () => {
    const modelId = models.anthropic.haiku.id;
    const { hooks, snapshot } = fixture({ rollingCapMicros: 200_000 }, modelId);
    const onStepReady = mock();
    const model = new MockLanguageModelV4({
      doGenerate: {
        ...finished,
        content: [{ type: "tool-call", toolCallId: "tc1", toolName: "lookup", input: "{}" }],
        finishReason: { unified: "tool-calls", raw: "tool_calls" },
        providerMetadata: { gateway: { cost: "0.2" } },
      },
    });

    await expect(
      generateText({
        model,
        prompt: "Look it up",
        maxRetries: 0,
        ...withSubagentCostLimits(hooks, {
          modelId,
          onStepReady,
          instructions: "Gather evidence",
          toolSchemaText: "[]",
          research: true,
        }),
        tools: { lookup: tool({ inputSchema: z.object({}), execute: async () => "Found" }) },
        stopWhen: isStepCount(3),
      })
    ).rejects.toThrow("spend_limit");
    expect(model.doGenerateCalls).toHaveLength(1);
    expect(model.doGenerateCalls[0].maxOutputTokens).toBe(
      subagentRunLimits(true, modelId).maxOutputTokens
    );
    // The worker prepared the next step and saved its progress before admission refused it.
    expect(onStepReady).toHaveBeenCalledTimes(2);
    expect(onStepReady.mock.calls[0][0].steps).toHaveLength(0);
    expect(onStepReady.mock.calls[1][0].steps).toHaveLength(1);
    expect((await snapshot()).availableMicros).toBe(0);
  });

  test("a large requested cap is lowered on the actual streamed provider request", async () => {
    const { hooks, snapshot } = fixture({ bucketCapacityMicros: 80_000 });
    const model = new MockLanguageModelV4({
      doStream: {
        stream: convertArrayToReadableStream([
          { type: "stream-start", warnings: [] },
          { type: "text-start", id: "1" },
          { type: "text-delta", id: "1", delta: "Hi" },
          { type: "text-end", id: "1" },
          { type: "finish", finishReason: finished.finishReason, usage },
        ]),
      },
    });
    const output = streamText({
      ...hooks,
      model,
      prompt: "Hello",
      maxRetries: 0,
      maxOutputTokens: 9000,
    });

    expect(await output.text).toBe("Hi");
    expect(model.doStreamCalls[0].maxOutputTokens).toBeLessThan(1600);
    expect(model.doStreamCalls[0].maxOutputTokens).toBeGreaterThanOrEqual(1024);
    expect(await snapshot()).toMatchObject({ rollingMicros: 1_400, heldMicros: 0 });
  });

  test("object generation settles invalid JSON at the provider, with ledger recorded once", async () => {
    const { hooks, snapshot, record } = fixture();
    const model = new MockLanguageModelV4({ doGenerate: finished });

    await hooks.prepareStep();
    await expect(
      generateObject({
        ...hooks.spend.object(model),
        prompt: "JSON",
        maxRetries: 0,
        schema: z.object({ value: z.string() }),
      })
    ).rejects.toThrow();
    expect(await snapshot()).toMatchObject({ rollingMicros: 1_400, heldMicros: 0 });
    expect(record).toHaveBeenCalledTimes(1);
  });

  test("an unpriced model or broken reservation store fails closed", async () => {
    const { hooks } = fixture({}, "unknown/unpriced");
    const model = new MockLanguageModelV4({ doGenerate: finished });

    await expect(generateText({ ...hooks, model, prompt: "Hello", maxRetries: 0 })).rejects.toThrow(
      "spend_unavailable"
    );
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  test("an interrupted stream keeps its allowance, a preflight abort costs nothing", async () => {
    const { spend, snapshot } = fixture();
    const model = new MockLanguageModelV4({ doStream: { stream: new ReadableStream() } });
    const wrapper = meterProviderModel(model, spend, input);
    const options = { prompt: [], maxOutputTokens: 200 };

    await expect(
      wrapper.doStream({ ...options, abortSignal: AbortSignal.abort() })
    ).rejects.toThrow();
    expect((await snapshot()).rollingMicros).toBe(0);
    const { stream } = await wrapper.doStream(options);
    const reserved = (await snapshot()).heldMicros;
    expect(reserved).toBeGreaterThan(0);
    await stream.cancel();
    expect(await snapshot()).toMatchObject({ heldMicros: 0, rollingMicros: reserved });
  });

  test("a provider HTTP error charges only the input; an unknown failure keeps the hold", async () => {
    const refused = fixture();
    const httpError = new APICallError({
      message: "Rate limited",
      url: "https://example.invalid/v1",
      requestBodyValues: {},
      statusCode: 429,
    });
    const rejecting = new MockLanguageModelV4({
      doGenerate: async () => {
        throw httpError;
      },
    });
    const options = { prompt: [], maxOutputTokens: 200 };

    await expect(
      meterProviderModel(rejecting, refused.spend, input).doGenerate(options)
    ).rejects.toBe(httpError);
    const inputOnly = await refused.snapshot();

    const broken = fixture();
    const throwing = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("socket closed");
      },
    });

    await expect(
      meterProviderModel(throwing, broken.spend, input).doGenerate(options)
    ).rejects.toThrow("socket closed");
    const wholeHold = await broken.snapshot();

    expect(inputOnly.heldMicros).toBe(0);
    expect(wholeHold.heldMicros).toBe(0);
    expect(inputOnly.rollingMicros).toBeGreaterThan(0);
    expect(inputOnly.rollingMicros).toBeLessThan(wholeHold.rollingMicros);
  });

  test("Jev decisions use the same account and can settle a missing token count from the bill", async () => {
    const { spend, snapshot } = fixture();
    const doDecide = mock(async () => ({
      answers: {},
      warnings: [],
      providerMetadata: { gateway: { cost: "0.000042" } },
    }));
    const modelId = "typesafe-ai/jev";
    const model = meterDecisionModel(
      {
        specificationVersion: "v4",
        modelId,
        provider: "fixture",
        supportedQuestionTypes: ["boolean"],
        doDecide,
      },
      spend,
      { ...input, modelId }
    );
    await model.doDecide({ state: "example", questions: {} });
    expect(doDecide).toHaveBeenCalledTimes(1);
    expect(await snapshot()).toMatchObject({ heldMicros: 0, rollingMicros: 42 });
  });
});
