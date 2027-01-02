import { performance } from "node:perf_hooks";

import { auth } from "@clerk/nextjs/server";
import { generateText } from "ai";
import { NextResponse } from "next/server";
import { z } from "zod";

import { createAuthenticatedLlmBudgetHooks, budgetModelId } from "@/lib/plans/llm-budget-hooks";
import { guardMemoryDispatch } from "@/lib/memory/lifecycle/dispatch";
import { memoryPermit, memoryStillCurrent } from "@/lib/memory/lifecycle/authority";
import { getSupabaseUserId } from "@/data/supabase/profiles";
import { KNOWLEDGE_GATEWAY_PROVIDER_OPTIONS } from "@/lib/knowledge/gateway-options";
import { CLASSIFIER_SYSTEM_PROMPT } from "@/lib/knowledge/prompts";
import { recordLlmCall } from "@/lib/llm/metrics";
import { checkLlmMessageLimit } from "@/lib/rate-limit/llm";
import { models } from "@/lib/schemas/chat-models";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";

export const maxDuration = 15;

const CLASSIFY_MODEL = models.openai.luna.id;

const ClassifyBodySchema = z.object({
  text: z.string().trim().min(1).max(20_000),
});

function parseSubstantial(raw: string): boolean {
  const token = raw.trim().split(/\s+/)[0]?.toUpperCase() ?? "";

  if (token.startsWith("Y")) return true;
  if (token.startsWith("N")) return false;

  return false;
}

export async function POST(req: Request) {
  const user = await auth();

  if (!user?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sbUserId = await getSupabaseUserId(user.userId);

  if (sbUserId.error || !sbUserId.data) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const permit = await memoryPermit(sbUserId.data);
  const changed = () =>
    NextResponse.json({ error: "Memory is off or has changed." }, { status: 409 });

  if (!permit) return changed();
  const planGate = await requirePlanBudget({ clerkUserId: user.userId, sbUserId: sbUserId.data });

  if (planGate) return planGate;

  const messageLimitResult = await checkLlmMessageLimit(sbUserId.data);

  if (!messageLimitResult.success) {
    return NextResponse.json(
      { error: messageLimitResult.error ?? "Too many requests" },
      { status: 429 }
    );
  }

  let body: z.infer<typeof ClassifyBodySchema>;

  try {
    body = ClassifyBodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
  }

  const start = performance.now();

  try {
    const hooks = await createAuthenticatedLlmBudgetHooks({
      modelId: budgetModelId(CLASSIFY_MODEL),
      operation: "/api/profile/knowledge/classify",
    });

    if (!(await memoryStillCurrent(sbUserId.data, permit))) return changed();
    const { text, usage } = await generateText({
      ...guardMemoryDispatch(sbUserId.data, permit, hooks),
      model: CLASSIFY_MODEL,
      instructions: CLASSIFIER_SYSTEM_PROMPT,
      prompt: body.text,
      maxOutputTokens: 8,
      providerOptions: KNOWLEDGE_GATEWAY_PROVIDER_OPTIONS,
    });

    recordLlmCall({
      persist: false,
      model: CLASSIFY_MODEL,
      usage,
      durationMs: performance.now() - start,
      metadata: { operation: "knowledge-classify", route: "/api/profile/knowledge/classify" },
    });

    if (!(await memoryStillCurrent(sbUserId.data, permit))) return changed();

    return NextResponse.json(
      { substantial: parseSubstantial(text) },
      { headers: { "cache-control": "private, no-store" } }
    );
  } catch {
    return NextResponse.json({ error: "Classification failed" }, { status: 500 });
  }
}
