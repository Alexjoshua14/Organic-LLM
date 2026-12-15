import "server-only";

import type { GatewayProviderOptions } from "@ai-sdk/gateway";
import type { LlmChatActorData } from "@/lib/api/chat-llm-gate";
import type { z } from "zod";
import type { IntentReview, PersonaReview } from "./intake";

import { generateText, Output } from "ai";

import {
  EscalationVerdictSchema,
  INTENT_POLISH_SYSTEM,
  IntentPolishSchema,
  PERSONA_MERGE_SYSTEM,
  PersonaMergeSchema,
  StartersSchema,
} from "./intake";
import { JEV_BENIGN_FLOOR, jevIntentDecision, jevPersonaDecision } from "./jev-decisions";

import { getConversationSummary, getMessages, getThreadOwnerContext } from "@/data/supabase/chat";
import { loadBtwContextSnapshot } from "@/lib/chat/btw-context";
import { jevRouterCallConfig } from "@/lib/llm/subagents/orchestrator/router-zdr";
import { createOwnerLlmBudgetHooks, createLlmBudgetHooks } from "@/lib/plans/llm-budget-hooks";
import { getPlanBudgetForUser } from "@/lib/plans/plan-budget";
import { models } from "@/lib/schemas/chat";
import { supabaseServer } from "@/lib/supabase/server";
import { gatewayAttribution } from "@/lib/usage/gateway-attribution";

/**
 * Live model calls and data loads for the thread-tuning routes. Every call is ZDR.
 *
 * - **Jev** is a decision model: it answers typed questions (the binary safety call, domain
 *   scores, depth) through `experimental_decide`, and can't write text. About 600 tokens a call.
 * - **GPT-6 Luna** writes what Jev can't: the intent label and summary, the merged persona, and
 *   starters. A few hundred tokens a call, under the owner's plan budget.
 * - **Sonnet** reviews only what either flagged (`escalate`).
 */

const ROUTE = "/api/chat/[id]/tuning";

/** Stronger reviewer, used only when the scan or Jev flags the text. */
export const ESCALATION_MODEL_ID = models.anthropic.sonnet.id;
/** Cheapest current tier ($0.10/$0.50 per M) for the text Jev can't write. */
export const POLISH_MODEL_ID = models.openai.luna.id;

async function decisionFor(actor: LlmChatActorData, operation: string) {
  const budget = await createOwnerLlmBudgetHooks({
    ownerId: actor.sbUserId,
    clerkUserId: actor.clerkUserId,
    modelId: jevRouterCallConfig().model,
    operation,
    route: ROUTE,
  });

  return budget.spend.decision();
}

async function zdrObject<T extends z.ZodTypeAny>(params: {
  actor: LlmChatActorData;
  modelId: string;
  operation: string;
  system: string;
  prompt: string;
  schema: T;
  maxOutputTokens: number;
}): Promise<z.infer<T>> {
  const res = await generateText({
    ...createLlmBudgetHooks({
      ownerId: params.actor.sbUserId,
      clerkUserId: params.actor.clerkUserId,
      modelId: params.modelId,
      operation: params.operation,
      route: ROUTE,
    }),
    model: params.modelId,
    instructions: params.system,
    prompt: params.prompt,
    output: Output.object({ schema: params.schema }),
    maxOutputTokens: params.maxOutputTokens,
    providerOptions: {
      gateway: {
        zeroDataRetention: true,
        ...gatewayAttribution({ userId: params.actor.sbUserId, operation: params.operation }),
      } satisfies GatewayProviderOptions,
    },
  });

  return res.output as z.infer<T>;
}

export const liveThreadTuningDeps = {
  // On Vercel the Gateway authenticates with the deployment's OIDC token instead of a key.
  hasGatewayKey: () => Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN),
  planBudgetAllows: async ({ clerkUserId, sbUserId }: LlmChatActorData) =>
    (await getPlanBudgetForUser({ clerkUserId, ownerId: sbUserId })).canDispatch,
  threadOwner: async (threadId: string) => {
    const owner = await getThreadOwnerContext(threadId);

    return owner.data ? { ownerId: owner.data.ownerId } : ("missing" as const);
  },
  /** Jev decides, Luna writes; both in parallel. Either failing fails the review (closed). */
  reviewIntent: async ({
    text,
    actor,
  }: {
    text: string;
    actor: LlmChatActorData;
  }): Promise<IntentReview> => {
    const [decision, polish] = await Promise.all([
      decisionFor(actor, "thread-tuning-intent-jev").then((model) =>
        jevIntentDecision(text, model)
      ),
      zdrObject({
        actor,
        modelId: POLISH_MODEL_ID,
        operation: "thread-tuning-intent",
        system: INTENT_POLISH_SYSTEM,
        prompt: `<user_intent>\n${text}\n</user_intent>`,
        schema: IntentPolishSchema,
        maxOutputTokens: 300,
      }),
    ]);

    return {
      verdict: decision.benign >= JEV_BENIGN_FLOOR ? "pass" : "flag",
      label: polish.label,
      summary: polish.summary,
      domains: decision.domains,
      depth: decision.depth,
    };
  },
  reviewPersona: async ({
    current,
    instruction,
    actor,
  }: {
    current: string | null;
    instruction: string;
    actor: LlmChatActorData;
  }): Promise<PersonaReview> => {
    const [benign, merged] = await Promise.all([
      decisionFor(actor, "thread-tuning-persona-jev").then((model) =>
        jevPersonaDecision(instruction, model)
      ),
      zdrObject({
        actor,
        modelId: POLISH_MODEL_ID,
        operation: "thread-tuning-persona",
        system: PERSONA_MERGE_SYSTEM,
        prompt: `<current_persona>\n${current ?? "(none yet)"}\n</current_persona>\n<instruction>\n${instruction}\n</instruction>`,
        schema: PersonaMergeSchema,
        maxOutputTokens: 400,
      }),
    ]);

    return {
      verdict: benign >= JEV_BENIGN_FLOOR ? "pass" : "flag",
      persona: merged.persona,
      change: merged.change,
    };
  },
  escalate: ({
    system,
    prompt,
    actor,
  }: {
    system: string;
    prompt: string;
    actor: LlmChatActorData;
  }) =>
    zdrObject({
      actor,
      modelId: ESCALATION_MODEL_ID,
      operation: "thread-tuning-escalation",
      system,
      prompt,
      schema: EscalationVerdictSchema,
      maxOutputTokens: 200,
    }),
  loadSnapshot: async (threadId: string) => {
    const snapshot = await loadBtwContextSnapshot({
      loadSummary: async () => (await getConversationSummary(threadId)).data,
      loadMessages: async () => (await getMessages(threadId)).data,
    });

    return snapshot.includedMessages > 0 ? snapshot.text : null;
  },
  loadRecentTitles: async (ownerId: string) => {
    const sb = await supabaseServer();
    const { data } = await sb
      .from("threads")
      .select("title")
      .eq("owner_id", ownerId)
      .not("title", "is", null)
      .order("updated_at", { ascending: false })
      .limit(8);

    return (data ?? []).map((row) => row.title ?? "").filter(Boolean);
  },
  generateStarters: async ({
    system,
    prompt,
    actor,
  }: {
    system: string;
    prompt: string;
    actor: LlmChatActorData;
  }) =>
    (
      await zdrObject({
        actor,
        modelId: POLISH_MODEL_ID,
        operation: "thread-tuning-starters",
        system,
        prompt,
        schema: StartersSchema,
        maxOutputTokens: 200,
      })
    ).starters,
};
