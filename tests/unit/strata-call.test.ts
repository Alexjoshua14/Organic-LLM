import { expect, mock, spyOn, test } from "bun:test";
import { generateText, Output } from "ai";
import { MockLanguageModelV4 } from "ai/test";

import { strataCallOptions } from "@/lib/llm/strata-call";
import { StrataRefinementSchema } from "@/lib/schemas/strata";
import { spendGuard } from "@/lib/spend-guard";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

const ownerId = "00000000-0000-4000-8000-000000000065";
const route = "/api/prototypes/strata";
// The spend guard refuses a model it cannot price, so this must be a listed one.
const modelId = "google/gemini-3.1-flash-lite";
const prompt = "Synthetic note, never stored in telemetry.";
const response = { refinedTitle: "Synthetic", refinedText: "A short note." };

function makeModel(text: string) {
  return new MockLanguageModelV4({
    modelId,
    doGenerate: {
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 60, noCache: 40, cacheRead: 20, cacheWrite: 0 },
        outputTokens: { total: 25, text: 22, reasoning: 3 },
      },
      providerMetadata: { gateway: { cost: "0.001234" } },
      warnings: [],
    },
  });
}

for (const [kind, text] of [
  ["text", "A title"],
  ["object", JSON.stringify(response)],
  ["malformed", "{bad"],
] as const) {
  test(
    "Strata records a single " + kind + " SDK response with the trusted owner and billed cost",
    async () => {
      const insert = mock(async (_row: unknown) => ({ error: null }));
      const db = spyOn(supabaseAdmin, "from").mockImplementation(() => ({ insert }) as never);
      const reserve = spyOn(spendGuard, "reserveSpend").mockResolvedValue({
        holdId: "hold",
        maxOutputTokens: 512,
      } as never);
      const settle = spyOn(spendGuard, "settleSpend").mockResolvedValue({
        settled: true,
        chargedMicros: 1_234,
      });
      const operation = kind === "text" ? "strata.title" : "strata.refine";
      try {
        const model = makeModel(text);
        const signal = new AbortController().signal;
        const options = strataCallOptions({ model, operation, ownerId, route, signal });
        expect(options.abortSignal).toBe(signal);
        if (kind === "text") {
          const result = await generateText({ model, prompt, ...options });
          expect(result.text).toBe(text);
        } else {
          const result = generateText({
            model,
            prompt,
            output: Output.object({ schema: StrataRefinementSchema }),
            ...options,
          });
          if (kind === "malformed") await expect(result).rejects.toThrow();
          else expect((await result).output).toEqual(response);
        }
        expect(model.doGenerateCalls).toHaveLength(1);
        expect(model.doGenerateCalls[0].providerOptions?.gateway).toEqual({
          zeroDataRetention: true,
          user: ownerId,
          tags: ["op:" + operation],
        });
        expect(reserve).toHaveBeenCalledTimes(1);
        expect(reserve.mock.calls[0][0]).toBe(ownerId);
        expect(settle.mock.calls).toEqual([
          [ownerId, "hold", { kind: "completed", actualMicros: 1_234 }],
        ]);
        expect(db).toHaveBeenCalledWith("llm_usage_events");
        expect(insert).toHaveBeenCalledTimes(1);
        expect(insert.mock.calls[0][0]).toMatchObject({
          owner_id: ownerId,
          model_id: modelId,
          operation,
          route,
          surface: "stage",
          input_tokens: 60,
          output_tokens: 25,
          cached_input_tokens: 20,
          cache_reported: true,
          reasoning_tokens: 3,
          cost_usd: 0.001234,
        });
        expect(JSON.stringify(insert.mock.calls)).not.toContain(prompt);
      } finally {
        db.mockRestore();
        reserve.mockRestore();
        settle.mockRestore();
      }
    }
  );
}
