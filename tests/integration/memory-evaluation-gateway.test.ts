import { afterAll, expect, spyOn, test } from "bun:test";
import * as sdk from "@ai-sdk/gateway";

import { mockModulePreservingReal } from "../helpers/module-mock";

import * as admin from "@/lib/admin/require-admin";
import * as budgets from "@/lib/plans/llm-budget-hooks";
import { models } from "@/lib/schemas/chat-models";

const actor = { sbUserId: "fake-admin-id", clerkUserId: "fake-clerk-id" };

function offlineFetch(
  handler: (...args: Parameters<typeof fetch>) => Promise<Response>
): typeof fetch {
  return Object.assign(handler, {
    preconnect() {
      throw new Error("Unexpected preconnect");
    },
  });
}

const denyNetwork = spyOn(globalThis, "fetch").mockImplementation(
  offlineFetch(async () => {
    throw new Error("Unexpected external request");
  })
);

type Call = { model: string | null; path: string; body: Record<string, unknown> };
const calls: Call[] = [];
const intercepted = sdk.createGateway({
  baseURL: "https://intercept.invalid/v4/ai",
  apiKey: "unused",
  // Run both AI SDK adapters and intercept the serialized POST. No real
  // network transport or deployment credential participates in this check.
  fetch: offlineFetch(async (input, init) => {
    const path = new URL(String(input)).pathname;
    const headers = new Headers(init?.headers);
    const model = headers.get("ai-model-id") ?? headers.get("ai-language-model-id");
    const body = JSON.parse(String(init?.body));

    calls.push({ model, path, body });
    const decision = path.endsWith("/decision-model");
    const chat = model === models.openai.luna.id;
    const provider = decision ? "typesafe-ai" : chat ? "openai" : "anthropic";
    const providerMetadata = {
      gateway: {
        enabledZeroDataRetention: true,
        routing: { originalModelId: model, finalProvider: provider },
        cost: "0.00001",
      },
    };

    if (decision) {
      const affirmative = { type: "boolean", probability: 0.9 };

      return Response.json({
        answers: { relationship: affirmative, conflict: affirmative, unclear: affirmative },
        usage: { inputTokens: 20, outputTokens: 3 },
        providerMetadata,
      });
    }
    let text = "Fictional result";

    if (!chat) {
      const prompt = body.prompt.find((message: { role: string }) => message.role === "user");
      const packet = JSON.parse(prompt.content[0].text);

      text = JSON.stringify({
        type: "none",
        memoryIds: packet.records.map((record: { id: string }) => record.id),
      });
    }

    return Response.json({
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: {
        inputTokens: { total: 20, noCache: 20, cacheRead: 0, cacheWrite: 0 },
        outputTokens: { total: 3, text: 3, reasoning: 0 },
      },
      providerMetadata,
    });
  }),
});

const restores = [
  mockModulePreservingReal("@ai-sdk/gateway", sdk, { gateway: intercepted }),
  mockModulePreservingReal("@/lib/admin/require-admin", admin, { requireAdmin: async () => actor }),
  mockModulePreservingReal("@/lib/plans/llm-budget-hooks", budgets, {
    createLlmBudgetHooks: () => ({
      prepareStep: async () => ({}),
      onStepFinish: async () => {},
    }),
  }),
];

afterAll(() => {
  for (const restore of restores.reverse()) restore();
  denyNetwork.mockRestore();
});

test("the actual SDK serializes provider pins and ZDR for the fictional Jev, librarian and chat requests", async () => {
  const { runGatewayEvaluation } = await import("@/lib/evals/memory/gateway");
  const { answerEvaluationQuestion } = await import("@/lib/admin/memory-evals/ask");
  const run = await runGatewayEvaluation({ actor, id: crypto.randomUUID() });

  expect(run.status).toBe("completed");
  expect(
    await answerEvaluationQuestion({
      run,
      actor,
      input: { question: "Which case failed?", previousQuestions: [], index: 0 },
      signal: new AbortController().signal,
    })
  ).toBe("Fictional result");
  expect(denyNetwork).not.toHaveBeenCalled();
  expect(new Set(calls.map(({ model }) => model))).toEqual(
    new Set(["typesafe-ai/jev", models.anthropic.sonnet.id, models.openai.luna.id])
  );
  for (const { path, model, body } of calls) {
    const decision = model === "typesafe-ai/jev";
    const chat = model === models.openai.luna.id;

    expect(path).toBe(decision ? "/v4/ai/decision-model" : "/v4/ai/language-model");
    expect(body.providerOptions).toEqual({
      gateway: {
        only: [decision ? "typesafe-ai" : chat ? "openai" : "anthropic"],
        zeroDataRetention: true,
      },
    });
    expect(JSON.stringify(body)).not.toContain(actor.sbUserId);
    expect(JSON.stringify(body)).not.toContain(actor.clerkUserId);
    if (decision) {
      expect(Object.keys(body.questions as object).sort()).toEqual([
        "conflict",
        "relationship",
        "unclear",
      ]);
      expect(JSON.stringify(body.stateParts)).toContain("records");
    }
  }
}, 30_000);
