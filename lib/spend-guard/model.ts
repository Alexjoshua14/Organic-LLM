import type { LanguageModel } from "ai";
import type { SpendGuard } from "./guard";

import { APICallError, gateway } from "ai";

import { estimateInputTokens, modelMicrosPerToken } from "./estimate";
import { DEFAULT_OUTPUT_RESERVE_TOKENS, MICROS_PER_USD, MIN_CLAMPED_OUTPUT_TOKENS } from "./policy";

import { computeUsageCostUsd } from "@/lib/rate-limit/llm-cost";
import { readGatewayBilledCostUsd } from "@/lib/usage/gateway-attribution";

type ProviderModel = Extract<LanguageModel, { specificationVersion: "v4" }>;
type Options = Parameters<ProviderModel["doGenerate"]>[0];
type Account = {
  ownerId: string;
  modelId: string;
  assignment?: { reservationId: string; binding: string };
};
type Charge = {
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  providerMetadata?: unknown;
};

function billedMicros(modelId: string, usage: Charge) {
  const billed = readGatewayBilledCostUsd(usage.providerMetadata);

  if (billed !== undefined) return billed * MICROS_PER_USD;
  if (usage.inputTokens == null || usage.outputTokens == null) return null;

  return computeUsageCostUsd(modelId, usage) * MICROS_PER_USD;
}

type Result = Awaited<ReturnType<ProviderModel["doGenerate"]>>;

function usageFor(result: Pick<Result, "usage" | "providerMetadata">): Charge {
  return {
    inputTokens: result.usage.inputTokens.total,
    cachedInputTokens: result.usage.inputTokens.cacheRead,
    outputTokens: result.usage.outputTokens.total,
    providerMetadata: result.providerMetadata,
  };
}

async function admit(
  guard: SpendGuard,
  account: Account,
  options: { maxOutputTokens?: number; abortSignal?: AbortSignal },
  tokens: number
) {
  const { ownerId, modelId } = account;
  const price = modelMicrosPerToken(modelId);
  const cap = options.maxOutputTokens ?? DEFAULT_OUTPUT_RESERVE_TOKENS;
  const grant = await guard.reserveSpend(
    ownerId,
    {
      inputMicros: Math.ceil(tokens * price.input),
      assignment: account.assignment,
      outputMicrosPerToken: price.output,
      maxOutputTokens: cap,
      minOutputTokens: Math.min(cap, MIN_CLAMPED_OUTPUT_TOKENS),
    },
    { signal: options.abortSignal }
  );
  let settled = false;

  async function finish(result?: Charge) {
    if (settled) return;
    settled = true;
    const actual = result && billedMicros(modelId, result);

    // If the provider accepted the call but no final usage arrived, preserve
    // the whole reservation. A retry has to pass admission on its own.
    await guard.settleSpend(
      ownerId,
      grant.holdId,
      actual == null ? { kind: "unknown" } : { kind: "completed", actualMicros: actual }
    );
  }

  /**
   * The call threw before a stream existed. An HTTP error from the provider means it answered
   * without generating, so only the input is charged; the SDK retries each attempt with its own
   * reservation, and a burst of 429s must not burn a worst-case hold per attempt. Any other
   * error leaves the outcome unknown and keeps the whole hold.
   */
  async function fail(error: unknown) {
    if (!APICallError.isInstance(error)) return finish();
    if (settled) return;
    settled = true;
    await guard.settleSpend(ownerId, grant.holdId, { kind: "failed" });
  }

  async function checkBeforeSend() {
    if (options.abortSignal?.aborted) {
      settled = true;
      await guard.settleSpend(ownerId, grant.holdId, { kind: "released" });
      options.abortSignal.throwIfAborted();
    }
  }

  return { maxOutputTokens: grant.maxOutputTokens, finish, fail, checkBeforeSend };
}

type DecisionModel = ReturnType<typeof gateway.decisionModel>;

/** Jev's typed decisions use doDecide rather than doGenerate. */
export function meterDecisionModel(
  model: string | DecisionModel,
  guard: SpendGuard,
  account: Account
): DecisionModel {
  const base = typeof model === "string" ? gateway.decisionModel(model) : model;

  return {
    specificationVersion: "v4",
    provider: base.provider,
    modelId: base.modelId,
    supportedQuestionTypes: base.supportedQuestionTypes,
    async doDecide(options) {
      const admission = await admit(
        guard,
        account,
        options,
        estimateInputTokens({
          prompt: { state: options.state, questions: options.questions },
        })
      );

      await admission.checkBeforeSend();
      try {
        const result = await base.doDecide({
          ...options,
          maxOutputTokens: admission.maxOutputTokens,
        });

        await admission.finish({ ...result.usage, providerMetadata: result.providerMetadata });

        return result;
      } catch (error) {
        await admission.fail(error);
        throw error;
      }
    },
  };
}

/**
 * Meter the SDK's actual provider call, after step preparation, schema expansion,
 * message trimming and tool selection. Each retry gets a separate reservation.
 * Caller identity is resolved on the server and never enters provider options.
 */
export function meterProviderModel(
  model: LanguageModel,
  guard: SpendGuard,
  account: Account
): ProviderModel {
  const base = typeof model === "string" ? gateway(model) : model;

  if (base.specificationVersion !== "v4") {
    throw new Error("Cannot meter this language model version");
  }

  function reserve(options: Options) {
    return admit(
      guard,
      account,
      options,
      estimateInputTokens({
        messages: options.prompt,
        prompt: { tools: options.tools, format: options.responseFormat },
      })
    );
  }

  return {
    specificationVersion: "v4",
    get provider() {
      return base.provider;
    },
    get modelId() {
      return base.modelId;
    },
    get supportedUrls() {
      return base.supportedUrls;
    },
    async doGenerate(options) {
      const admission = await reserve(options);

      await admission.checkBeforeSend();
      try {
        const result = await base.doGenerate({
          ...options,
          maxOutputTokens: admission.maxOutputTokens,
        });

        await admission.finish(usageFor(result));

        return result;
      } catch (error) {
        await admission.fail(error);
        throw error;
      }
    },
    async doStream(options) {
      const admission = await reserve(options);

      await admission.checkBeforeSend();
      try {
        const result = await base.doStream({
          ...options,
          maxOutputTokens: admission.maxOutputTokens,
        });
        const reader = result.stream.getReader();
        const stream: typeof result.stream = new ReadableStream({
          async pull(controller) {
            try {
              const part = await reader.read();

              if (part.done) {
                await admission.finish();
                controller.close();

                return;
              }
              if (part.value.type === "finish") await admission.finish(usageFor(part.value));
              controller.enqueue(part.value);
            } catch (error) {
              await admission.finish();
              controller.error(error);
            }
          },
          async cancel(reason) {
            await Promise.all([reader.cancel(reason), admission.finish()]);
          },
        });

        return { ...result, stream };
      } catch (error) {
        await admission.fail(error);
        throw error;
      }
    },
  };
}
