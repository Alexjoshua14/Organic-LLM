import "server-only";

import { GatewayProviderOptions } from "@ai-sdk/gateway";
import { generateText } from "ai";

import { guardMemoryDispatch } from "./lifecycle/dispatch";
import { memoryStillCurrent } from "./lifecycle/authority";

import { LENS_OVERVIEW_MODEL } from "@/lib/memory/lens-overview-input";
import { createAuthenticatedLlmBudgetHooks, budgetModelId } from "@/lib/plans/llm-budget-hooks";
import { recordLlmCall } from "@/lib/llm/metrics";

const SYSTEM = `You write a brief overview of a set of user memory snippets shown on one page of a settings UI.
Rules:
- Plain prose only, no bullet lists unless essential (prefer one short paragraph).
- At most 120 words.
- Describe themes and kinds of information stored; do not invent facts beyond the snippets.
- If snippets are sparse or unrelated, say so neutrally.`;

/** An overview is a transient view of one authorized selection. */
export async function generateLensOverviewText(
  sbUserId: string,
  userBlob: string,
  generation: number
) {
  const hooks = await createAuthenticatedLlmBudgetHooks({
    modelId: budgetModelId(LENS_OVERVIEW_MODEL),
    operation: "memory/lens-overview-llm",
  });

  if (!(await memoryStillCurrent(sbUserId, { generation }))) throw new Error("Memory changed.");
  const start = performance.now();
  const result = await generateText({
    ...guardMemoryDispatch(sbUserId, { generation }, hooks),
    model: LENS_OVERVIEW_MODEL,
    instructions: SYSTEM,
    prompt: `Memory snippets on this page:\n${userBlob}`,
    maxOutputTokens: 320,
    temperature: 0.3,
    providerOptions: {
      gateway: {
        zeroDataRetention: true,
      } satisfies GatewayProviderOptions,
    },
  });
  const durationMs = performance.now() - start;

  recordLlmCall({
    persist: false,
    model: LENS_OVERVIEW_MODEL,
    usage: result.usage,
    durationMs,
    metadata: { operation: "memory-lens-overview", route: "/api/memory/lens-overview" },
  });

  if (!(await memoryStillCurrent(sbUserId, { generation }))) throw new Error("Memory changed.");

  return result.text.trim();
}
