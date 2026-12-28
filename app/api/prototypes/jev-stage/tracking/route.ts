import { z } from "zod";

import { ergonConfigForUser } from "@/lib/llm/ergon-config";
import { requireLabAccess } from "@/lib/admin/lab-access";
import { readStageErgonTicket, readStageTicketWindow } from "@/lib/jev-stage/ergon-read";
import {
  ErgonTicketId,
  MAX_TRACKED_TICKETS,
  MAX_DISPLAYED_TICKETS,
  TicketWindowSchema,
} from "@/lib/jev-stage/ergon-tracking";
import { checkJevStageLimit } from "@/lib/jev-stage/limit";

const PollRequest = z
  .object({
    ids: z.array(ErgonTicketId).max(MAX_DISPLAYED_TICKETS + MAX_TRACKED_TICKETS),
    queries: z.array(TicketWindowSchema).max(5).default([]),
  })
  .refine(({ ids, queries }) => ids.length + queries.length > 0);
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request) {
  try {
    const actor = await requireLabAccess();

    if (!actor) return Response.json({ error: "Unauthorized" }, { status: 401, headers });
    if (!(await checkJevStageLimit(actor.sbUserId)))
      return Response.json({ error: "Too many requests" }, { status: 429, headers });

    const input = PollRequest.safeParse(await request.json().catch(() => null));

    if (!input.success)
      return Response.json({ error: "Invalid tickets" }, { status: 400, headers });

    const config = await ergonConfigForUser(actor.sbUserId, "reads");

    if (!config)
      return Response.json({ error: "Ergon read access required" }, { status: 403, headers });
    const queries = [...new Map(input.data.queries.map((q) => [JSON.stringify(q), q])).values()];
    const windows = await Promise.all(queries.map((query) => readStageTicketWindow(config, query)));
    const tickets = new Map(windows.flat().map((ticket) => [ticket.id, ticket]));
    const ids = [...new Set(input.data.ids.map((id) => id.toUpperCase()))].filter(
      (id) => !tickets.has(id)
    );

    // Bound concurrent connector sessions even for a full board.
    for (let i = 0; i < ids.length; i += MAX_TRACKED_TICKETS) {
      const batch = await Promise.all(
        ids
          .slice(i, i + MAX_TRACKED_TICKETS)
          .map((id) => readStageErgonTicket(actor.sbUserId, id, config))
      );

      for (const ticket of batch) if (ticket) tickets.set(ticket.id, ticket);
    }

    return Response.json(
      { tickets: [...tickets.values()], windows: windows.map((rows) => rows.map((row) => row.id)) },
      { headers }
    );
  } catch {
    return Response.json({ error: "Ergon tracking is unavailable" }, { status: 502, headers });
  }
}
