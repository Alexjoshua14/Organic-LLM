import z from "zod";
import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

import { getSupabaseUserId } from "@/data/supabase/profiles";
import { getThreadOwnerContext } from "@/data/supabase/chat";
import { clientErrorJson, logRouteError } from "@/lib/api/client-safe-error";
import { readJsonWithLimit, RequestTooLargeError } from "@/lib/api/persona-owner";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";
import { runArcadiaManualCompaction } from "@/lib/api/run-arcadia-manual-compaction";
import { ARCADIA_COMPACT_GUIDANCE_MAX_CHARS } from "@/lib/chat/arcadia-manual-compaction";
import { createLogger } from "@/lib/logger";
import { checkArcadiaSettingsCompactLimit } from "@/lib/rate-limit/arcadia-chat-settings";
import { DEFAULT_CHAT_MODEL } from "@/lib/schemas/chat";
import { supabaseServer } from "@/lib/supabase/server";

export const maxDuration = 60;

const logger = createLogger("app/api/chat/[id]/arcadia/compact/route.ts");

const CompactRequestSchema = z.object({
  /** Optional one-off trailing `/compact` instructions; bounded; single-use. */
  guidance: z.string().max(ARCADIA_COMPACT_GUIDANCE_MAX_CHARS).optional(),
});

/**
 * POST /api/chat/[id]/arcadia/compact
 *
 * Arcadia `/compact [guidance]`: fold older turns into the thread summary without sending a
 * chat turn. Uses the same condenser + budget path as background condensation.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const clerkUser = await auth();

  if (!clerkUser?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sbUserIdResult = await getSupabaseUserId(clerkUser.userId);

  if (sbUserIdResult.error || sbUserIdResult.data === null) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const { id: chatId } = await params;
  const sbUserId = sbUserIdResult.data;
  const planGate = await requirePlanBudget({ clerkUserId: clerkUser.userId, sbUserId });

  if (planGate) return planGate;

  const threadOwnerContext = await getThreadOwnerContext(chatId);

  if (threadOwnerContext.error || !threadOwnerContext.data) {
    return NextResponse.json({ error: "Thread not found" }, { status: 404 });
  }

  if (threadOwnerContext.data.ownerId !== sbUserId) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const sb = await supabaseServer();
  const { data: threadRow, error: threadError } = await sb
    .from("threads")
    .select("feature")
    .eq("id", chatId)
    .single();

  if (threadError || !threadRow) {
    return NextResponse.json({ error: "Thread not found" }, { status: 404 });
  }

  if (threadRow.feature !== "arcadia" && threadRow.feature !== "aion") {
    return NextResponse.json({ error: "Not an Arcadia thread" }, { status: 400 });
  }

  let json: unknown = {};

  try {
    if (req.body) json = await readJsonWithLimit(req, 8192);
  } catch (error) {
    if (error instanceof RequestTooLargeError) {
      return NextResponse.json({ error: "Request too large" }, { status: 413 });
    }

    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = CompactRequestSchema.safeParse(json);

  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }

  const limitResult = await checkArcadiaSettingsCompactLimit(sbUserId, chatId);

  if (!limitResult.success) {
    return NextResponse.json({ error: limitResult.error ?? "Too many requests" }, { status: 429 });
  }

  const result = await runArcadiaManualCompaction({
    chatId,
    modelId: DEFAULT_CHAT_MODEL.id,
    guidance: parsed.data.guidance,
  });

  if (result.status === "busy") {
    return NextResponse.json({ status: "busy" }, { status: 409 });
  }

  if (result.status === "noop") {
    return NextResponse.json({
      status: "noop",
      reason: result.reason,
    });
  }

  if (result.status === "error") {
    logRouteError(logger, "POST", result.error);

    return clientErrorJson(500);
  }

  return NextResponse.json({
    status: "compacted",
    condensedMessageCount: result.condensedMessageCount,
    previewUpdated: result.previewUpdated,
  });
}
