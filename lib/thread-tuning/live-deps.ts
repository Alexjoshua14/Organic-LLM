import "server-only";

import type { GatewayProviderOptions } from "@ai-sdk/gateway";
import type { LlmChatActorData } from "@/lib/api/chat-llm-gate";
import type { z } from "zod";

import { generateObject } from "ai";

import {
  EscalationVerdictSchema,
  IntentReviewSchema,
  INTENT_REVIEW_SYSTEM,
  PERSONA_REVIEW_SYSTEM,
  PersonaReviewSchema,
  StartersSchema,
} from "./intake";

import { getConversationSummary, getMessages, getThreadOwnerContext } from "@/data/supabase/chat";
import { loadBtwContextSnapshot } from "@/lib/chat/btw-context";
import { jevRouterCallConfig } from "@/lib/llm/subagents/orchestrator/router-zdr";
import { createLlmBudgetHooks } from "@/lib/plans/llm-budget-hooks";
import { getPlanBudgetForUser } from "@/lib/plans/plan-budget";
import { models } from "@/lib/schemas/chat";
import { supabaseServer } from "@/lib/supabase/server";
import { gatewayAttribution } from "@/lib/usage/gateway-attribution";

/**
 * Live model calls and data loads for the thread-tuning routes. Every call is ZDR and runs under
 * the owner's plan budget, attributed by operation in the Gateway spend report.
 */

const ROUTE = "/api/chat/[id]/tuning";

/** Stronger reviewer, used only when the scan or Jev flags the text. */
export const ESCALATION_MODEL_ID = models.anthropic.sonnet.id;

async function zdrObject<T extends z.ZodTypeAny>(params: {
  actor: LlmChatActorData;
  modelId: string;
  operation: string;
  system: string;
  prompt: string;
  schema: T;
  maxOutputTokens: number;
}): Promise<z.infer<T>> {
  const res = await generateObject({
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
    schema: params.schema,
    maxOutputTokens: params.maxOutputTokens,
    providerOptions: {
      gateway: {
        zeroDataRetention: true,
        ...gatewayAttribution({ userId: params.actor.sbUserId, operation: params.operation }),
      } satisfies GatewayProviderOptions,
    },
  });

  return res.object as z.infer<T>;
}

function jevModelId(): string {
  // Throws unless Jev advertises mandatory ZDR; the call above forces ZDR regardless.
  return jevRouterCallConfig().model;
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
  reviewIntent: ({ text, actor }: { text: string; actor: LlmChatActorData }) =>
    zdrObject({
      actor,
      modelId: jevModelId(),
      operation: "thread-tuning-intent",
      system: INTENT_REVIEW_SYSTEM,
      prompt: `<user_intent>\n${text}\n</user_intent>`,
      schema: IntentReviewSchema,
      maxOutputTokens: 260,
    }),
  reviewPersona: ({
    current,
    instruction,
    actor,
  }: {
    current: string | null;
    instruction: string;
    actor: LlmChatActorData;
  }) =>
    zdrObject({
      actor,
      modelId: jevModelId(),
      operation: "thread-tuning-persona",
      system: PERSONA_REVIEW_SYSTEM,
      prompt: `<current_persona>\n${current ?? "(none yet)"}\n</current_persona>\n<instruction>\n${instruction}\n</instruction>`,
      schema: PersonaReviewSchema,
      maxOutputTokens: 400,
    }),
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
        modelId: jevModelId(),
        operation: "thread-tuning-starters",
        system,
        prompt,
        schema: StartersSchema,
        maxOutputTokens: 160,
      })
    ).starters,
};
