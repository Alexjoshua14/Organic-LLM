import { expect, mock, spyOn, test } from "bun:test";
import { generateText, Output } from "ai";
import { MockLanguageModelV4 } from "ai/test";

import { strataCallOptions } from "@/lib/llm/strata-call";
import { StrataRefinementSchema } from "@/lib/schemas/strata";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

const ownerId = "00000000-0000-4000-8000-000000000065";
const route = "/api/prototypes/strata";
const prompt = "Synthetic note, never stored in telemetry.";
const response = { refinedTitle: "Synthetic", refinedText: "A short note." };

function makeModel(text: string) {
  return new MockLanguageModelV4({
    modelId: "test/test-strata",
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
        expect(db).toHaveBeenCalledWith("llm_usage_events");
        expect(insert).toHaveBeenCalledTimes(1);
        expect(insert.mock.calls[0][0]).toMatchObject({
          owner_id: ownerId,
          model_id: "test/test-strata",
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
      }
    }
  );
}
