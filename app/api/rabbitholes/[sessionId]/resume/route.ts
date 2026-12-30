import { auth } from "@clerk/nextjs/server";
import { after, NextResponse } from "next/server";

import { getSessionById } from "@/data/supabase/rabbitholes";
import { clientErrorJson, logRouteError } from "@/lib/api/client-safe-error";
import { createLogger } from "@/lib/logger";
import {
  incompleteGenerationStep,
  rabbitHoleGenerationHasStalled,
} from "@/lib/rabbit-holes/generation-step";
import { runGenerationAndPersist } from "@/lib/rabbit-holes/runGenerationAndPersist";
import { supabaseServer } from "@/lib/supabase/server";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";
import { getSupabaseUserId } from "@/data/supabase/profiles";

export const maxDuration = 300;

const logger = createLogger("app/api/rabbitholes/[sessionId]/resume/route.ts");

/**
 * POST /api/rabbitholes/[sessionId]/resume
 *
 * Restarts an interrupted article at its first unfinished step.
 */
export async function POST(req: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const clerkUser = await auth();

  if (!clerkUser?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sbUserIdResult = await getSupabaseUserId(clerkUser.userId);

  if (sbUserIdResult.error || !sbUserIdResult.data) {
    return NextResponse.json({ error: "User not found" }, { status: 404 });
  }

  const planGate = await requirePlanBudget({
    clerkUserId: clerkUser.userId,
    sbUserId: sbUserIdResult.data,
  });

  if (planGate) return planGate;

  const { sessionId } = await params;
  const body = (await req.json().catch(() => null)) as { nodeId?: unknown } | null;
  const supabase = await supabaseServer();
  const res = await getSessionById(sessionId, supabase);

  if (res.error || !res.data) {
    logger.error("POST", "Session not found or error loading");

    return NextResponse.json({ error: "Session not found" }, { status: 404 });
  }

  const session = res.data;
  const nodeId = body?.nodeId ?? session.generatingNodeId ?? session.activeNodeId;
  const node =
    typeof nodeId === "string" && Object.hasOwn(session.nodesById, nodeId)
      ? session.nodesById[nodeId]
      : undefined;

  if (!node) {
    return NextResponse.json({ error: "Node not found" }, { status: 404 });
  }

  if (node.articleHtml?.trim()) {
    return NextResponse.json({ message: "Article already available" });
  }

  const now = Date.now();

  if (
    session.generatingNodeId &&
    !rabbitHoleGenerationHasStalled(session.updatedAt ?? session.createdAt, now)
  ) {
    return NextResponse.json({ error: "Generation already in progress" }, { status: 409 });
  }

  try {
    // Match the snapshot we checked so overlapping retries schedule one job.
    const claim = supabase
      .from("rabbit_hole_sessions")
      .update({
        generating_node_id: node.id,
        generation_step: incompleteGenerationStep(node),
        active_node_id: node.id,
        updated_at: new Date(now).toISOString(),
      })
      .eq("session_id", sessionId);
    const matchingNode = session.generatingNodeId
      ? claim.eq("generating_node_id", session.generatingNodeId)
      : claim.is("generating_node_id", null);
    const matchingSession = session.updatedAt
      ? matchingNode.eq("updated_at", session.updatedAt)
      : matchingNode.is("updated_at", null);
    const { data, error } = await matchingSession.select("session_id").maybeSingle();

    if (error) throw error;
    if (!data) {
      return NextResponse.json({ error: "Session changed during retry" }, { status: 409 });
    }

    // A resumed checkpoint carries no record of the original turn's consent.
    const ownerId = sbUserIdResult.data;

    after(() => runGenerationAndPersist(sessionId, node.id, { ownerId, memoryGeneration: null }));

    return NextResponse.json({ sessionId, nodeId: node.id }, { status: 202 });
  } catch (error) {
    logRouteError(logger, "POST", error);

    return clientErrorJson(500);
  }
}
