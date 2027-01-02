import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

import { getSupabaseUserId } from "@/data/supabase/profiles";
import { getConversationSummary, getThreadOwnerContext } from "@/data/supabase/chat";
import { supabaseServer } from "@/lib/supabase/server";

export const maxDuration = 15;

/**
 * GET /api/chat/[id]/arcadia/thread-meta
 *
 * Returns display title and conversation summary for the Arcadia settings modal.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const clerkUser = await auth();

  if (!clerkUser?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sbUserIdResult = await getSupabaseUserId(clerkUser.userId);

  if (sbUserIdResult.error || sbUserIdResult.data === null) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const { id: chatId } = await params;
  const threadOwnerContext = await getThreadOwnerContext(chatId);

  if (threadOwnerContext.error || !threadOwnerContext.data) {
    return NextResponse.json({ error: "Thread not found" }, { status: 404 });
  }

  if (threadOwnerContext.data.ownerId !== sbUserIdResult.data) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const sb = await supabaseServer();
  const { data: threadRow, error: threadError } = await sb
    .from("threads")
    .select("title, feature")
    .eq("id", chatId)
    .eq("owner_id", sbUserIdResult.data)
    .single();

  if (threadError || !threadRow) {
    return NextResponse.json({ error: "Thread not found" }, { status: 404 });
  }

  if (threadRow.feature !== "arcadia" && threadRow.feature !== "aion") {
    return NextResponse.json({ error: "Not an Arcadia thread" }, { status: 400 });
  }

  const title =
    threadRow.title != null && String(threadRow.title).trim() !== ""
      ? String(threadRow.title).trim()
      : null;

  // Only the canonical reader checks the owner's current derivative stamp.
  // The legacy threads.conversation_summary preview is never a fallback.
  const result = await getConversationSummary(chatId);
  const summary = result.error ? null : result.data?.trim() || null;

  return NextResponse.json(
    { data: { title, summary } },
    { headers: { "Cache-Control": "private, no-store" } }
  );
}
