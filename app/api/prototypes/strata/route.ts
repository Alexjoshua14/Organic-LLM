import { auth } from "@clerk/nextjs/server";
import { generateObject } from "ai";

import { createLlmBudgetHooks } from "@/lib/plans/llm-budget-hooks";
import { getStrataPageById } from "@/data/supabase/strata";
import { getSupabaseUserId } from "@/data/supabase/profiles";
import { clientErrorResponse } from "@/lib/api/client-safe-error";
import { createLogger } from "@/lib/logger";
import {
  STRATA_TEXT_SOURCE_BODY_MAX,
  StrataCompositionSchema,
  StrataGenerateRequestSchema,
  StrataGenerationContextSchema,
  StrataRefinementSchema,
  StrataSectionsSnapshotSchema,
  type StrataGenerationContext,
} from "@/lib/schemas/strata";
import { getStrataCreateSystemPrompt } from "@/lib/system-prompt/strata-create";
import { getStrataUpdateSystemPrompt } from "@/lib/system-prompt/strata-update";
import { buildPromptSafeRawInputBlock, sanitizeRawUserInput } from "@/lib/strata/input-safety";
import { buildRawDiffSummary } from "@/lib/strata/raw-diff";
import { KNOWLEDGE_GATEWAY_PROVIDER_OPTIONS } from "@/lib/knowledge/gateway-options";
import { models } from "@/lib/schemas/chat-models";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";

export const maxDuration = 60;

const logger = createLogger("app/api/prototypes/strata/route.ts");

export async function POST(req: Request) {
  const { userId } = await auth();

  if (!userId) return clientErrorResponse(401, "Unauthorized");

  const parsed = StrataGenerateRequestSchema.safeParse(await req.json().catch(() => null));

  if (!parsed.success) return clientErrorResponse(400, "Invalid generation request.");

  const { data: ownerId, error } = await getSupabaseUserId(userId);

  if (error || !ownerId) return clientErrorResponse(404, "Profile not found.");

  const { mode, pageId, sectionsSnapshot, rawGenerationMetadata, overwriteElaborated } =
    parsed.data;

  try {
    // A snapshot carries the latest edits, including local pages. Never write from this route.
    const page = !sectionsSnapshot && pageId ? await getStrataPageById(pageId) : null;

    if (!sectionsSnapshot && page?.page.owner_id !== ownerId) {
      return clientErrorResponse(404, "Strata page not found");
    }
    const sections =
      sectionsSnapshot ??
      StrataSectionsSnapshotSchema.parse(
        Object.fromEntries(
          Object.entries(page?.sections ?? {}).map(([key, section]) => [key, section.content])
        )
      );
    const previous = StrataGenerationContextSchema.safeParse(
      page?.sections.raw_text.contentJson?.generationContext ??
        rawGenerationMetadata?.generationContext
    ).data;

    if (
      Object.values(sections).some((text) => text.length > STRATA_TEXT_SOURCE_BODY_MAX) ||
      (previous?.lastGeneratedRawText.length ?? 0) > STRATA_TEXT_SOURCE_BODY_MAX
    ) {
      return clientErrorResponse(413, "Shorten your sources or instructions before generating.");
    }
    const raw = sanitizeRawUserInput(sections.raw_text);

    if (!raw.trim()) return clientErrorResponse(400, "Write a note or add a source first.");
    const gate = await requirePlanBudget({ clerkUserId: userId, sbUserId: ownerId });

    if (gate) return gate;

    const refineOnly = !overwriteElaborated && Boolean(sections.elaborated.trim());
    const update = mode === "update";
    const diff =
      update && previous ? buildRawDiffSummary(previous.lastGeneratedRawText, raw) : undefined;
    const instructions = (update ? getStrataUpdateSystemPrompt : getStrataCreateSystemPrompt)({
      designInstructions: sections.design_instructions,
      aiInstructions: sections.ai_instructions,
      refineOnly,
    });
    const prompt = [
      buildPromptSafeRawInputBlock(raw),
      update &&
        JSON.stringify({
          previousDraft: sections.refined_text,
          previousSynthesis: refineOnly ? undefined : sections.elaborated,
          delta: diff,
        }),
    ]
      .filter(Boolean)
      .join("\n");
    const model = models.google.flash.id;
    // The gate above authorized this single structured call. Keep the SDK's awaited charge
    // callback even if the provider returns malformed JSON.
    const { onStepFinish } = createLlmBudgetHooks({
      ownerId,
      clerkUserId: userId,
      modelId: model,
      operation: refineOnly ? "strata.refine" : `strata.${mode}`,
      route: "/api/prototypes/strata",
    });
    const { object } = await generateObject({
      model,
      instructions,
      prompt,
      schema: refineOnly ? StrataRefinementSchema : StrataCompositionSchema,
      maxOutputTokens: refineOnly ? 4096 : 8192,
      maxRetries: 1,
      abortSignal: req.signal,
      providerOptions: KNOWLEDGE_GATEWAY_PROVIDER_OPTIONS,
      onStepFinish,
    });

    const nextContext: StrataGenerationContext = {
      lastGeneratedRawText: raw,
      lastGeneratedAt: new Date().toISOString(),
      lastGenerationMode: mode,
      lastRawDiffSummary: diff,
    };

    return Response.json({
      ...object,
      refinedTitle: object.refinedTitle
        .replace(/\s+/g, " ")
        .trim()
        .split(" ")
        .slice(0, 8)
        .join(" ")
        .slice(0, 255),
      ...(refineOnly ? { elaborated: sections.elaborated } : {}),
      rawGenerationContext: nextContext,
    });
  } catch (err) {
    if (req.signal.aborted) return clientErrorResponse(499, "Generation canceled.");
    // Model errors can contain the original sources or partial output.
    logger.error("POST", err instanceof Error ? err.name : "Generation failed");

    return clientErrorResponse(
      502,
      "Strata couldn't finish the draft. Your sources are unchanged. Try again."
    );
  }
}
