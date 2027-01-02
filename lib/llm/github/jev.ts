import "server-only";

import { experimental_decide as decide } from "ai";

import { createOwnerLlmBudgetHooks } from "@/lib/plans/llm-budget-hooks";
import { GITHUB_JEV_MODEL_ID } from "@/lib/llm/github/models";
import { parseJevEvaluateResponse, type GithubJevRoute } from "@/lib/llm/github/route";

export type GithubJevState = {
  question: string;
  path: string;
  bytes: number;
  callerRequested: string;
  preview: string;
};

/**
 * Ask Jev which fidelity and distiller fit this read.
 * Returns null when the gateway key is missing or the call fails, so the heuristic can run.
 */
export async function evaluateGithubRoute(
  state: GithubJevState,
  ownerId: string
): Promise<GithubJevRoute | null> {
  const key = process.env.AI_GATEWAY_API_KEY?.trim();

  if (!key) return null;

  const preview = state.preview.slice(0, 8_000);

  try {
    const budget = await createOwnerLlmBudgetHooks({
      ownerId,
      modelId: GITHUB_JEV_MODEL_ID,
      operation: "github-route",
      route: "/api/chat",
    });
    const result = await decide({
      model: budget.spend.decision(),
      state: JSON.stringify({
        question: state.question.slice(0, 2_000),
        path: state.path,
        bytes: state.bytes,
        callerRequested: state.callerRequested,
        preview,
      }),
      questions: {
        fidelity: {
          type: "choice",
          instructions:
            "How much repository detail should the main chat model receive? Prefer the smallest option that can answer the question.",
          criteria: {
            summary: "Orientation is enough. Do not spend context on source text.",
            excerpts: "A few relevant code blocks are required.",
            raw: "The question needs exact source, and a short capped slice is enough.",
          },
        },
        distiller: {
          type: "choice",
          instructions: "Which smaller model should distill this repository text?",
          criteria: {
            luna: "Default prose distillation.",
            terra: "Architecture, review, or a subtle change.",
            haiku: "Short factual question.",
            kimi: "Code excerpts or a code-heavy file.",
          },
        },
      },
      providerOptions: {
        gateway: {
          zeroDataRetention: true,
          only: ["typesafe-ai"],
        },
      },
      abortSignal: AbortSignal.timeout(8_000),
    });

    return parseJevEvaluateResponse(result);
  } catch {
    // No provider retry here. The local routing heuristic is free and any
    // subsequent distillation has its own plan and spend check.
    return null;
  }
}
