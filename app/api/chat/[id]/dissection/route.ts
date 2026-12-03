import z from "zod";

import { getMessages, getThreadOwnerContext } from "@/data/supabase/chat";
import { requireLlmChatActor } from "@/lib/api/chat-llm-gate";
import { clientErrorResponse } from "@/lib/api/client-safe-error";
import { heuristicTitle, replyPlainText, storedDissectionTitle } from "@/lib/dissection/title";
import { persistDissectionTitle } from "@/lib/dissection/title-server";
import { getPlanBudgetForUser } from "@/lib/plans/plan-budget";

export const maxDuration = 20;

const BodySchema = z.object({ messageId: z.string().min(1).max(128) });

/**
 * POST /api/chat/[id]/dissection — the one-line title for an assistant reply's dissection card.
 * Returns the stored title, or writes one for a reply saved before titles existed. The client
 * shows an instant heuristic meanwhile, so this is never on the critical path.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireLlmChatActor({ planBudget: false });

  if (gate.error != null) return gate.error;
  const { sbUserId, clerkUserId } = gate.data!;
  const { id: threadId } = await params;
  let json: unknown;

  try {
    json = await req.json();
  } catch {
    return clientErrorResponse(400, "Invalid JSON");
  }
  const parsed = BodySchema.safeParse(json);

  if (!parsed.success) return clientErrorResponse(400, "Invalid body");
  const owner = await getThreadOwnerContext(threadId);

  if (owner.error || !owner.data) return clientErrorResponse(404, "Thread not found");
  if (owner.data.ownerId !== sbUserId) return clientErrorResponse(403, "Forbidden");

  const messages = await getMessages(threadId);
  const message = messages.data?.find(
    (m) => m.id === parsed.data.messageId && m.role === "assistant"
  );

  if (!message) return clientErrorResponse(404, "Message not found");
  const stored = storedDissectionTitle(message);

  if (stored) return Response.json(stored);

  const budget = await getPlanBudgetForUser({ clerkUserId, ownerId: sbUserId }).catch(() => null);

  if (!budget?.canDispatch || !process.env.AI_GATEWAY_API_KEY) {
    return Response.json(heuristicTitle(replyPlainText(message)));
  }

  const title = await persistDissectionTitle({
    chatId: threadId,
    ownerId: sbUserId,
    clerkUserId,
    message,
    route: "/api/chat/[id]/dissection",
  });

  return Response.json(title ?? heuristicTitle(replyPlainText(message)));
}
