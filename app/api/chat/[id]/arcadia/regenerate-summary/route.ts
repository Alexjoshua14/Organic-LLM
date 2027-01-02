import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

import { getSupabaseUserId } from "@/data/supabase/profiles";
import { getConversationSummary, getThreadOwnerContext } from "@/data/supabase/chat";
import { clientErrorJson, logRouteError } from "@/lib/api/client-safe-error";
import { regenerateChatSummary } from "@/lib/llm/chat-helpers";
import { createLogger } from "@/lib/logger";
import { checkArcadiaSettingsSummaryLimit } from "@/lib/rate-limit/arcadia-chat-settings";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";

export const maxDuration = 60;

const logger = createLogger("app/api/chat/[id]/arcadia/regenerate-summary/route.ts");

/**
 * POST /api/chat/[id]/arcadia/regenerate-summary
 *
 * Regenerates the Arcadia conversation summary from the Arcadia settings modal.
 */
export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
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

  const limitResult = await checkArcadiaSettingsSummaryLimit(sbUserId, chatId);

  if (!limitResult.success) {
    return NextResponse.json({ error: limitResult.error ?? "Too many requests" }, { status: 429 });
  }

  const result = await regenerateChatSummary(chatId);

  if (result.busy) {
    return NextResponse.json({ status: "busy", error: result.error }, { status: 409 });
  }

  if (result.error) {
    if (result.error === "No messages found for chat") {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    logRouteError(logger, "POST", result.error);

    return clientErrorJson(500);
  }

  // A saved draft can be invalidated before the response leaves this route.
  const current = await getConversationSummary(chatId);
  const headers = { "Cache-Control": "private, no-store" };

  if (current.error || !current.data || current.data !== result.data) {
    return NextResponse.json(
      { error: "Summary changed or is unavailable. Refresh the chat settings." },
      { status: 409, headers }
    );
  }

  return NextResponse.json(
    { data: current.data, previewUpdated: result.previewUpdated },
    { headers }
  );
}
