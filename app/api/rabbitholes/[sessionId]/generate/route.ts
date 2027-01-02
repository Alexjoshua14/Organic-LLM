import { auth } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

import { getSupabaseUserId } from "@/data/supabase/profiles";
import { clientErrorJson, logRouteError } from "@/lib/api/client-safe-error";
import { createLogger } from "@/lib/logger";
import { checkRabbitHoleNodeLimit } from "@/lib/rate-limit/llm";
import { memoryPermit } from "@/lib/memory/lifecycle/authority";
import { scheduleNodeGeneration } from "@/lib/rabbit-holes/scheduleNodeGeneration";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";

export const maxDuration = 300;

const logger = createLogger("app/api/rabbitholes/[sessionId]/generate/route.ts");

type Body = { nodeId?: string; session?: string; memoryEnabled?: boolean };

/**
 * POST /api/rabbitholes/[sessionId]/generate
 *
 * Schedules async node generation. Returns 202 + jobId; generation runs after response via after().
 */
export async function POST(req: Request, { params }: { params: Promise<{ sessionId: string }> }) {
  const clerkUser = await auth();

  if (!clerkUser?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const sbUserIdResult = await getSupabaseUserId(clerkUser.userId);

  if (sbUserIdResult.error || sbUserIdResult.data === null) {
    return NextResponse.json({ error: "User not found in supabase" }, { status: 404 });
  }

  const sbUserId = sbUserIdResult.data;
  const planGate = await requirePlanBudget({ clerkUserId: clerkUser.userId, sbUserId });

  if (planGate) return planGate;

  const nodeLimitResult = await checkRabbitHoleNodeLimit(sbUserId);

  if (!nodeLimitResult.success) {
    return NextResponse.json(
      { error: nodeLimitResult.error ?? "Rabbit Hole node limit exceeded" },
      { status: 429 }
    );
  }

  const { sessionId } = await params;

  let body: Body;

  try {
    body = (await req.json()) as Body;
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const nodeId = body?.nodeId;

  if (!nodeId || typeof nodeId !== "string") {
    return NextResponse.json({ error: "Missing or invalid nodeId" }, { status: 400 });
  }

  const session = typeof body?.session === "string" ? body.session : undefined;

  try {
    const memory = await memoryPermit(
      sbUserId,
      body.memoryEnabled === undefined || body.memoryEnabled === true
    );
    const { jobId } = await scheduleNodeGeneration({
      ownerId: sbUserId,
      memoryGeneration: memory?.generation ?? null,
      sessionId,
      nodeId,
      serializedSession: session,
    });

    return NextResponse.json({ jobId, sessionId, nodeId }, { status: 202 });
  } catch (error) {
    logRouteError(logger, "POST", error);

    return clientErrorJson(500);
  }
}
