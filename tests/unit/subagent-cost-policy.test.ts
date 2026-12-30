import type { ModelMessage } from "ai";

import { describe, expect, test } from "bun:test";

import { estimateTokenCountSync } from "@/lib/chat/tokenizer";
import { selectSubagentModel } from "@/lib/llm/subagents/orchestrator/cost-policy";
import {
  SUBAGENT_MAX_INPUT_TOKENS,
  SUBAGENT_MAX_RUN_COST_USD,
  prepareSubagentStep,
  subagentRunLimits,
} from "@/lib/llm/subagents/worker/cost-limits";
import { getModelCost } from "@/lib/rate-limit/llm-cost";
import { models } from "@/lib/schemas/chat-models";

const haiku = models.anthropic.haiku.id;

const step = {
  stepNumber: 0,
  steps: [] as Array<{ usage: { outputTokens?: number } }>,
  messages: [
    { role: "user", content: "Read the evidence and compare the options." },
  ] as ModelMessage[],
  instructions: "Research the assigned question using primary sources.",
  toolSchemaText: "[]",
  research: true,
};

describe("subagent model selection", () => {
  test("defaults to economy independently of the orchestrator's model", () => {
    expect(selectSubagentModel({ zeroDataRetention: true })).toEqual({
      ok: true,
      modelId: models.anthropic.haiku.id,
      tier: "economy",
    });
  });

  test("standard is bounded to the configured model and needs a meaningful reason", () => {
    expect(
      selectSubagentModel({ tier: "standard", reason: "architect", zeroDataRetention: true }).ok
    ).toBe(false);
    expect(
      selectSubagentModel({
        tier: "standard",
        reason: "Resolve concurrency and recovery invariants in the implementation.",
        zeroDataRetention: true,
      })
    ).toEqual({ ok: true, modelId: models.anthropic.sonnet.id, tier: "standard" });
  });
});

describe("bounded worker steps", () => {
  test("ordinary workers and research workers have smaller distinct loop allowances", () => {
    expect(subagentRunLimits(false, haiku).maxSteps).toBe(12);
    expect(subagentRunLimits(true, haiku).maxSteps).toBe(20);
    expect(subagentRunLimits(true, haiku).maxInputTokens).toBe(96_000);
    expect(subagentRunLimits(true, haiku).maxRunCostUsd).toBe(1);
    expect(prepareSubagentStep(step).maxOutputTokens).toBe(32_000);
  });

  test("total output reduces the next call's cap and forces a usable final response", () => {
    const next = prepareSubagentStep({
      ...step,
      stepNumber: 4,
      steps: [{ usage: { outputTokens: 127_100 } }],
    });

    expect(next.maxOutputTokens).toBe(900);
    expect(next.toolChoice).toBe("none");
    expect(next.instructions).toContain("unfinished work");
  });

  test("the last allowed step wraps up without starting another tool cycle", () => {
    expect(prepareSubagentStep({ ...step, stepNumber: 19 }).toolChoice).toBe("none");
    expect(prepareSubagentStep({ ...step, research: false, stepNumber: 11 }).toolChoice).toBe(
      "none"
    );
    expect(() => prepareSubagentStep({ ...step, stepNumber: 20 })).toThrow("allowance exhausted");
  });

  test("exhausted or missing usage cannot start unbounded extra calls", () => {
    expect(() =>
      prepareSubagentStep({ ...step, steps: [{ usage: { outputTokens: 128_000 } }] })
    ).toThrow("allowance exhausted");
    expect(() =>
      prepareSubagentStep({
        ...step,
        stepNumber: 4,
        steps: Array.from({ length: 4 }, () => ({ usage: {} })),
      })
    ).toThrow("allowance exhausted");
  });

  test("large tool results and tool definitions are counted before another model call", () => {
    const large = "a distinct piece of captured evidence. ".repeat(20_000);

    expect(() =>
      prepareSubagentStep({ ...step, messages: [{ role: "user", content: large }] })
    ).toThrow("input exceeds its cost limit");
    expect(() => prepareSubagentStep({ ...step, toolSchemaText: large })).toThrow(
      "input exceeds its cost limit"
    );
  });

  test("later steps compact oversized tool results and finish instead of raising the input limit", () => {
    const evidence = "captured evidence from a primary source. ".repeat(12_000);
    const messages = [
      { role: "user" as const, content: "Compare the lease options and cite the sources." },
      {
        role: "assistant" as const,
        content: [
          {
            type: "tool-call" as const,
            toolCallId: "call-old",
            toolName: "research_read",
            input: { url: "https://example.test/old" },
          },
        ],
      },
      {
        role: "tool" as const,
        content: [
          {
            type: "tool-result" as const,
            toolCallId: "call-old",
            toolName: "research_read",
            output: { type: "text" as const, value: evidence },
          },
        ],
      },
      {
        role: "assistant" as const,
        content: [
          {
            type: "tool-call" as const,
            toolCallId: "call-new",
            toolName: "research_read",
            input: { url: "https://example.test/new" },
          },
        ],
      },
      {
        role: "tool" as const,
        content: [
          {
            type: "tool-result" as const,
            toolCallId: "call-new",
            toolName: "research_read",
            output: { type: "json" as const, value: { body: evidence } },
          },
        ],
      },
    ] satisfies ModelMessage[];
    const prepared = prepareSubagentStep({
      ...step,
      stepNumber: 2,
      steps: [{ usage: { outputTokens: 200, inputTokens: 800 } }, { usage: { outputTokens: 200 } }],
      messages,
    });
    const serialized = JSON.stringify(prepared.messages);

    expect(prepared.toolChoice).toBe("none");
    expect(prepared.instructions).toContain("unfinished work");
    expect(serialized).toContain("Compare the lease options");
    expect(serialized).toContain("compacted to stay within the token budget");
    expect(
      estimateTokenCountSync(`${prepared.instructions}\n[]\n${serialized}`)
    ).toBeLessThanOrEqual(SUBAGENT_MAX_INPUT_TOKENS);
  });

  test("a later step with one huge assignment compacts; a single huge step-0 message still throws", () => {
    const large = "a distinct piece of captured evidence. ".repeat(20_000);
    const prepared = prepareSubagentStep({
      ...step,
      stepNumber: 2,
      steps: [{ usage: { outputTokens: 40 } }, { usage: { outputTokens: 40 } }],
      messages: [{ role: "user", content: large }],
    });

    expect(prepared.toolChoice).toBe("none");
    expect(prepared.messages?.length).toBe(1);
    expect(
      estimateTokenCountSync(`${prepared.instructions}\n[]\n${JSON.stringify(prepared.messages)}`)
    ).toBeLessThanOrEqual(SUBAGENT_MAX_INPUT_TOKENS);
    expect(() =>
      prepareSubagentStep({
        ...step,
        stepNumber: 3,
        steps: [
          { usage: { outputTokens: 10 } },
          { usage: { outputTokens: 10 } },
          { usage: { outputTokens: 10 } },
        ],
        toolSchemaText: large,
      })
    ).toThrow("input exceeds its cost limit");
  });
});

function inputTokensCosting(modelId: string, usd: number): number {
  return Math.round((usd / getModelCost(modelId).inputPerMillion) * 1_000_000);
}

describe("output caps follow the model's price", () => {
  test("cheap models get room to write; priced, unlisted and small-output models get less", () => {
    const caps = (modelId: string) => {
      const { maxOutputTokens, totalOutputTokens } = subagentRunLimits(true, modelId);

      return [maxOutputTokens, totalOutputTokens];
    };

    expect(caps(haiku)).toEqual([32_000, 128_000]);
    expect(caps(models.anthropic.sonnet.id)).toEqual([16_000, 48_000]);
    expect(caps(models.anthropic.opus_5_5.id)).toEqual([16_000, 48_000]);
    expect(caps("example/unlisted")).toEqual([16_000, 48_000]);
    expect(caps("openai/gpt-oss-20b")[0]).toBe(8_000);
  });

  test("no step can spend past the ceiling, and tools stop while a report is affordable", () => {
    for (const modelId of [
      haiku,
      models.anthropic.sonnet.id,
      models.anthropic.opus_5_5.id,
      "anthropic/claude-fable-5.2",
    ]) {
      const { outputPerMillion } = getModelCost(modelId);

      for (const spentUsd of [0, 0.3, 0.6, 0.79, 0.9]) {
        const next = prepareSubagentStep({
          ...step,
          modelId,
          stepNumber: 1,
          steps: [{ usage: { inputTokens: inputTokensCosting(modelId, spentUsd), outputTokens: 0 } }],
        });
        const worstUsd = spentUsd + (next.maxOutputTokens * outputPerMillion) / 1_000_000;

        expect(worstUsd).toBeLessThanOrEqual(SUBAGENT_MAX_RUN_COST_USD);
        expect(next.maxOutputTokens).toBeGreaterThanOrEqual(1_200);
        if (spentUsd >= 0.8) expect(next.toolChoice).toBe("none");
      }
    }
  });

  test("a step names the limit that made it the last one", () => {
    const at = (change: object) => prepareSubagentStep({ ...step, stepNumber: 1, ...change }).wrapUp;

    expect(at({})).toBeUndefined();
    expect(at({ stepNumber: 19 })).toBe("step_limit");
    expect(at({ outOfTime: true })).toBe("time_limit");
    expect(at({ steps: [{ usage: { outputTokens: 127_100 } }] })).toBe("output_limit");
    expect(
      at({ steps: [{ usage: { inputTokens: inputTokensCosting(haiku, 0.85), outputTokens: 0 } }] })
    ).toBe("cost_limit");
    // A model too costly for tools answers in one step. Nothing was cut short.
    expect(at({ stepNumber: 0, modelId: "anthropic/claude-fable-5.2" })).toBeUndefined();
  });
});

describe("per-run dollar ceiling", () => {
  test("spend near 80% forces a tool-free wrap-up and spend past the ceiling stops the run", () => {
    expect(SUBAGENT_MAX_RUN_COST_USD).toBe(1);
    const below = prepareSubagentStep({
      ...step,
      stepNumber: 1,
      steps: [{ usage: { inputTokens: inputTokensCosting(haiku, 0.7), outputTokens: 100 } }],
    });
    const wrapping = prepareSubagentStep({
      ...step,
      stepNumber: 1,
      steps: [{ usage: { inputTokens: inputTokensCosting(haiku, 0.81), outputTokens: 0 } }],
    });

    expect(below.toolChoice).toBeUndefined();
    expect(wrapping.toolChoice).toBe("none");
    expect(wrapping.instructions).toContain("unfinished work");
    expect(() =>
      prepareSubagentStep({
        ...step,
        stepNumber: 1,
        steps: [{ usage: { inputTokens: inputTokensCosting(haiku, 1.01), outputTokens: 0 } }],
      })
    ).toThrow(/allowance exhausted \(cost \$/);
    expect(() =>
      prepareSubagentStep({
        ...step,
        stepNumber: 1,
        steps: [{ usage: { inputTokens: inputTokensCosting(haiku, 0.1), outputTokens: 0 } }],
        modelId: models.anthropic.sonnet.id,
      })
    ).toThrow(/allowance exhausted \(cost \$/);
  });

  test("another full step that would cross the ceiling finishes before that call", () => {
    const sonnet = models.anthropic.sonnet.id;
    const spentUsd = 0.75;
    const next = prepareSubagentStep({
      ...step,
      stepNumber: 1,
      modelId: sonnet,
      steps: [{ usage: { inputTokens: inputTokensCosting(sonnet, spentUsd), outputTokens: 0 } }],
    });

    expect(spentUsd).toBeLessThan(SUBAGENT_MAX_RUN_COST_USD * 0.8);
    expect(next.toolChoice).toBe("none");
    expect(
      prepareSubagentStep({
        ...step,
        stepNumber: 1,
        steps: [{ usage: { inputTokens: inputTokensCosting(haiku, spentUsd), outputTokens: 0 } }],
      }).toolChoice
    ).toBeUndefined();
  });

  test("the finishing step edits the instructions, so it drops Claude's signed thinking", () => {
    const call = { type: "tool-call" as const, toolCallId: "t1", toolName: "lookup", input: {} };
    const messages: ModelMessage[] = [
      { role: "user", content: "Compare the two routes." },
      {
        role: "assistant",
        content: [
          {
            type: "reasoning",
            text: "Look both up.",
            providerOptions: { anthropic: { signature: "sig" } },
          },
          call,
        ],
      },
    ];
    const at = (spentUsd: number) =>
      prepareSubagentStep({
        ...step,
        messages,
        stepNumber: 1,
        steps: [{ usage: { inputTokens: inputTokensCosting(haiku, spentUsd), outputTokens: 0 } }],
      });

    expect(at(0.01)).not.toHaveProperty("messages");
    const finishing = at(SUBAGENT_MAX_RUN_COST_USD * 0.85);

    expect(finishing.toolChoice).toBe("none");
    expect(finishing.messages).toEqual([messages[0]!, { role: "assistant", content: [call] }]);
  });

  test("a lower caller ceiling still wraps up at 80% of that ceiling", () => {
    const wrapping = prepareSubagentStep({
      ...step,
      stepNumber: 1,
      maxRunCostUsd: 0.05,
      steps: [{ usage: { inputTokens: inputTokensCosting(haiku, 0.041), outputTokens: 0 } }],
    });

    expect(wrapping.toolChoice).toBe("none");
    expect(() =>
      prepareSubagentStep({
        ...step,
        stepNumber: 1,
        maxRunCostUsd: 0.05,
        steps: [{ usage: { inputTokens: inputTokensCosting(haiku, 0.051), outputTokens: 0 } }],
      })
    ).toThrow(/allowance exhausted \(cost \$/);
  });
});
