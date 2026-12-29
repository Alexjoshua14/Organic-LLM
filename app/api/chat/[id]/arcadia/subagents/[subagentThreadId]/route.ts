import { randomUUID } from "crypto";

import { after, NextResponse } from "next/server";
import { z } from "zod";

import { requireLlmChatActor } from "@/lib/api/chat-llm-gate";
import { requireOwnedThread } from "@/lib/api/require-owned-thread";
import {
  dismissStoppedSubagent,
  resumeStoppedSubagent,
} from "@/lib/llm/subagents/threads/stopped-run";
import { createStoppedRunDeps } from "@/lib/llm/subagents/threads/stopped-run-deps";
import { createLogger } from "@/lib/logger";
import { tryDispatchThreadQueue } from "@/lib/message-queue/dispatch";
import { checkChatsActivityLimit } from "@/lib/rate-limit/chats";

/** A resumed run executes in `after()` here. See `SUBAGENT_RUN_MAX_DURATION_MS`. */
export const maxDuration = 300;

const BodySchema = z.object({
  action: z.enum(["dismiss", "resume"]),
  statusAt: z.number().int().nullable(),
});
const logger = createLogger("app/api/chat/[id]/arcadia/subagents/[subagentThreadId]/route.ts");

/**
 * POST /api/chat/[id]/arcadia/subagents/[subagentThreadId]
 *
 * What the user can do about a subagent that stopped short: dismiss it, which clears "Needs
 * attention", or resume it, which starts another run of the same assignment with fresh limits.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string; subagentThreadId: string }> }
) {
  const { id: orchestratorThreadId, subagentThreadId } = await params;
  const body = BodySchema.safeParse(await req.json().catch(() => null));

  if (!body.success || !z.uuid().safeParse(subagentThreadId).success)
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const owned = await requireOwnedThread(orchestratorThreadId);

  if (!owned.ok) return owned.response;
  const { sbUserId: ownerId, clerkUserId } = owned.actor;
  // Reads the row through its parent, so a thread of another orchestrator is simply not found.
  const deps = createStoppedRunDeps({
    ownerId,
    orchestratorThreadId,
    threadId: subagentThreadId,
    observedStatusAt: body.data.statusAt,
  });

  try {
    if (body.data.action === "dismiss") {
      const limit = await checkChatsActivityLimit(clerkUserId);

      if (!limit.success)
        return NextResponse.json({ error: limit.error ?? "Too many requests" }, { status: 429 });
      const dismissed = await dismissStoppedSubagent(deps);

      return dismissed.ok
        ? NextResponse.json({ ok: true })
        : NextResponse.json({ error: dismissed.error }, { status: dismissed.status });
    }

    // A resumed run spends like a message, so it passes the same limits and plan budget.
    const actor = await requireLlmChatActor({ streamAdmission: "atomic" });

    if (actor.error) return actor.error;
    const resumed = await resumeStoppedSubagent(deps, { newId: randomUUID });

    if (!resumed.ok) return NextResponse.json({ error: resumed.error }, { status: resumed.status });
    after(() => tryDispatchThreadQueue({ ownerId, clerkUserId, threadId: subagentThreadId }));

    return NextResponse.json({ ok: true });
  } catch (error) {
    logger.error("POST", "Subagent action failed", {
      action: body.data.action,
      errorName: error instanceof Error ? error.name : typeof error,
    });

    return NextResponse.json({ error: "That didn't work. Try again." }, { status: 503 });
  }
}
