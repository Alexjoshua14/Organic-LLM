import { NextResponse } from "next/server";

import {
  parsePageRequest,
  queryMessagePage,
  toMessagePage,
} from "@/data/supabase/thread-message-page";
import { requireOwnedThread } from "@/lib/api/require-owned-thread";
import { supabaseServer } from "@/lib/supabase/server";
import { withoutTurnTrace } from "@/lib/thread-metrics/trace";

const headers = { "Cache-Control": "no-store" };

/** Default to the newest page. Older history and background replies use opposite boundaries. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const gate = await requireOwnedThread(id);

  if (!gate.ok) return gate.response;
  const search = new URL(req.url).searchParams;
  const request =
    search.has("before") || search.has("after") ? parsePageRequest(id, search) : undefined;

  if (request === null) {
    return NextResponse.json({ error: "Invalid cursor" }, { status: 400, headers });
  }

  const { data, error } = await queryMessagePage(await supabaseServer(), id, request);

  if (error || !data) {
    return NextResponse.json({ error: "Could not load messages" }, { status: 500, headers });
  }
  const page = toMessagePage(data, gate.actor.sbUserId, request);

  return NextResponse.json({ ...page, messages: page.messages.map(withoutTurnTrace) }, { headers });
}
