import { z } from "zod";

import { requireLabAccess } from "@/lib/admin/lab-access";
import { readStageErgonTicket } from "@/lib/jev-stage/ergon-read";
import { ErgonTicketId, MAX_TRACKED_TICKETS } from "@/lib/jev-stage/ergon-tracking";
import { checkJevStageLimit } from "@/lib/jev-stage/limit";

const PollRequest = z.object({ ids: z.array(ErgonTicketId).min(1).max(MAX_TRACKED_TICKETS) });
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  try {
    const actor = await requireLabAccess();

    if (!actor) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
    if (!(await checkJevStageLimit(actor.sbUserId)))
      return Response.json({ error: "Too many requests" }, { status: 429, headers });

    const input = PollRequest.safeParse(await request.json().catch(() => null));

    if (!input.success) return Response.json({ error: "Invalid tickets" }, { status: 400, headers });

    const tickets = await Promise.all(
      [...new Set(input.data.ids)].map((id) => readStageErgonTicket(actor.sbUserId, id))
    );

    return Response.json({ tickets: tickets.filter((ticket) => ticket !== null) }, { headers });
  } catch {
    return Response.json({ error: "Ergon tracking is unavailable" }, { status: 502, headers });
  }
}
