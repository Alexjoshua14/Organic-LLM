import { performance } from "node:perf_hooks";

import { auth } from "@clerk/nextjs/server";
import { generateText } from "ai";
import { z } from "zod";

import { createAuthenticatedLlmBudgetHooks, budgetModelId } from "@/lib/plans/llm-budget-hooks";
import { getProfile, getSupabaseUserId } from "@/data/supabase/profiles";
import { formatMemoriesBlock } from "@/lib/knowledge/build-prompt";
import { KNOWLEDGE_GATEWAY_PROVIDER_OPTIONS } from "@/lib/knowledge/gateway-options";
import { KNOWLEDGE_INJECTION_GUARDRAIL, KNOWLEDGE_SYSTEM_PROMPT } from "@/lib/knowledge/prompts";
import { recordLlmCall } from "@/lib/llm/metrics";
import { memoryPermit, memoryStillCurrent } from "@/lib/memory/lifecycle/authority";
import { guardMemoryDispatch } from "@/lib/memory/lifecycle/dispatch";
import { eligibleDerivative } from "@/lib/memory/lifecycle/derivatives";
import { searchMemoriesForUser } from "@/lib/memory/operations";
import { checkLlmMessageLimit } from "@/lib/rate-limit/llm";
import { createLogger } from "@/lib/logger";
import { models } from "@/lib/schemas/chat-models";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";

export const maxDuration = 30;

const KNOWLEDGE_MODEL = models.anthropic.haiku.id;

const KnowledgeBodySchema = z.object({
  displayName: z.string().trim().min(1).max(120).optional(),
});

const logger = createLogger("app/api/profile/knowledge/route.ts");

export async function POST(req: Request) {
  const user = await auth();

  if (!user?.userId) {
    return new Response(JSON.stringify({ error: "Unauthorized" }), {
      status: 401,
      headers: { "Content-Type": "application/json" },
    });
  }

  const sbUserId = await getSupabaseUserId(user.userId);

  if (sbUserId.error || !sbUserId.data) {
    return new Response(JSON.stringify({ error: "User not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }

  const planGate = await requirePlanBudget({ clerkUserId: user.userId, sbUserId: sbUserId.data });

  if (planGate) return planGate;

  const messageLimitResult = await checkLlmMessageLimit(sbUserId.data);

  if (!messageLimitResult.success) {
    return new Response(
      JSON.stringify({ error: messageLimitResult.error ?? "Too many requests" }),
      { status: 429, headers: { "Content-Type": "application/json" } }
    );
  }

  let parsedBody: z.infer<typeof KnowledgeBodySchema> = {};

  try {
    const json = await req.json().catch(() => ({}));

    parsedBody = KnowledgeBodySchema.parse(json);
  } catch {
    return new Response(JSON.stringify({ error: "Invalid request body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const permit = await memoryPermit(sbUserId.data);
  const changed = () =>
    new Response("Memory is off, unavailable or changed. Reopen to try again.", {
      status: 409,
      headers: { "Cache-Control": "private, no-store" },
    });

  if (!permit) return changed();

  const profileResult = await getProfile(user.userId);
  const profile = profileResult.data;
  const displayName = parsedBody.displayName?.trim() || profile?.display_name?.trim() || "User";

  const memoryQuery =
    "profile biography identity work projects skills interests preferences goals personal context";

  const memoryResult = await searchMemoriesForUser(sbUserId.data, memoryQuery, { limit: 40 });
  const memories = memoryResult.data?.results ?? [];

  if (memoryResult.error) {
    logger.log("POST", `Memory search error: ${memoryResult.error}`);
  }

  const profileTree = await eligibleDerivative(sbUserId.data, "profile", profile?.profile_tree);
  const profileTreeJson = profileTree ? JSON.stringify(profileTree) : null;

  const memoriesBlock = formatMemoriesBlock(memories, 40);

  const system = `${KNOWLEDGE_SYSTEM_PROMPT}\n\n${KNOWLEDGE_INJECTION_GUARDRAIL}`;

  const prompt = `What do you know about ${displayName}?

PROFILE_TREE (JSON or none):
${profileTreeJson ?? "none"}

MEMORIES (evidence snippets):
${memoriesBlock}`;

  const start = performance.now();

  if (!(await memoryStillCurrent(sbUserId.data, permit))) return changed();
  try {
    const hooks = await createAuthenticatedLlmBudgetHooks({
      modelId: budgetModelId(KNOWLEDGE_MODEL),
      operation: "/api/profile/knowledge",
    });
    const result = await generateText({
      ...guardMemoryDispatch(sbUserId.data, permit, hooks),
      model: KNOWLEDGE_MODEL,
      instructions: system,
      prompt,
      maxOutputTokens: 900,
      providerOptions: KNOWLEDGE_GATEWAY_PROVIDER_OPTIONS,
      abortSignal: req.signal,
    });

    recordLlmCall({
      persist: false,
      model: KNOWLEDGE_MODEL,
      usage: result.usage,
      durationMs: performance.now() - start,
      metadata: { operation: "knowledge-summary", route: "/api/profile/knowledge" },
    });
    if (!(await memoryStillCurrent(sbUserId.data, permit))) return changed();

    return new Response(result.text, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return new Response("Knowledge summary unavailable.", {
      status: 503,
      headers: { "Cache-Control": "private, no-store" },
    });
  }
}
