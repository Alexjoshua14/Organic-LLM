import { z } from "zod";
import { after, NextResponse } from "next/server";

import { invalidRequestBody } from "@/lib/api/client-safe-error";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";
import { requestsApprovalRevision } from "@/lib/jev-stage/approval-policy";
import { JevApprovalDecisionSchema } from "@/lib/jev-stage/approval-schema";
import { resolveJevApproval } from "@/lib/jev-stage/approvals";
import { requireLabAccess } from "@/lib/admin/lab-access";
import { JEV_STAGE_HEARTBEAT_MS } from "@/lib/jev-stage/constants";
import {
  cancelJevStageDesign,
  retryJevStageDesign,
  scheduleJevStageDesign,
} from "@/lib/jev-stage/design";
import { checkJevStageLimit } from "@/lib/jev-stage/limit";
import { JevStageTurnRequestSchema, type JevStageStreamEvent } from "@/lib/jev-stage/schema";
import {
  cancelJevStageSpecialist,
  recoverJevStageSpecialists,
  scheduleJevStageSpecialists,
} from "@/lib/jev-stage/specialists";
import { readJevSnapshot, StaleJevHead } from "@/lib/jev-stage/store";
import { JevStageTurnError, resetJevStage, runJevStageTurn } from "@/lib/jev-stage/turn";

export const maxDuration = 300;

const headers = { "Cache-Control": "private, no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

function ndjsonStream(run: (emit: (event: JevStageStreamEvent) => void) => Promise<void>) {
  const encoder = new TextEncoder();
  let disconnected = false;
  let execution: Promise<void> | undefined;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      execution = (async () => {
        const emit = (event: JevStageStreamEvent) => {
          if (disconnected) return;
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        };

        const heartbeat = setInterval(() => emit({ type: "heartbeat" }), JEV_STAGE_HEARTBEAT_MS);

        try {
          await run(emit);
        } catch (error) {
          emit({
            type: "error",
            message: error instanceof JevStageTurnError ? error.message : "Jev Stage turn failed",
            ...(error instanceof JevStageTurnError && error.code ? { code: error.code } : {}),
          });
        } finally {
          clearInterval(heartbeat);
          if (!disconnected) controller.close();
        }
      })();
    },
    cancel() {
      disconnected = true;
    },
  });

  after(() => execution);

  return new Response(stream, {
    headers: {
      ...headers,
      "Content-Type": "application/x-ndjson; charset=utf-8",
    },
  });
}

export async function GET() {
  try {
    const lab = await requireLabAccess();

    if (!lab) return json({ error: "Unauthorized" }, 401);
    if (!(await checkJevStageLimit(lab.sbUserId))) return json({ error: "Too many requests" }, 429);
    // Reconciliation is read-only. It never consumes a card or schedules work.
    return json(await readJevSnapshot(lab.sbUserId));
  } catch {
    return json({ error: "Could not load Jev Stage" }, 500);
  }
}

export async function POST(req: Request) {
  try {
    const lab = await requireLabAccess();

    if (!lab) return json({ error: "Unauthorized" }, 401);
    if (!(await checkJevStageLimit(lab.sbUserId, true)))
      return json({ error: "Too many requests" }, 429);
    let raw: unknown;

    try {
      raw = await req.json();
    } catch {
      return json({ error: "Invalid JSON" }, 400);
    }
    const identity = { ownerId: lab.sbUserId, clerkUserId: lab.clerkUserId };
    const approval = JevApprovalDecisionSchema.safeParse(raw);

    if (approval.success) {
      if (approval.data.approved) {
        if (requestsApprovalRevision(approval.data.note)) {
          return json(
            {
              error:
                "This note looks like a change. Decline this proposal and describe the revision.",
            },
            422
          );
        }
      }
      const result = await resolveJevApproval({
        ownerId: identity.ownerId,
        decision: approval.data,
        checkBudget: () => requirePlanBudget(lab),
      });

      if (!result)
        return json({ error: "This approval changed or expired. Review the latest Stage." }, 409);
      if (result instanceof Response) return result;

      return json(result, ["claimed", "executing"].includes(result.attempt.status) ? 202 : 200);
    }
    if (raw && typeof raw === "object" && "action" in raw && raw.action === "decide-approval") {
      return json({ error: "Invalid approval. Reload Stage to review the current proposal." }, 400);
    }
    const design = z
      .discriminatedUnion("action", [
        z.object({ action: z.literal("retry-design") }).strict(),
        z.object({ action: z.literal("cancel-design"), jobId: z.string().uuid() }).strict(),
        z.object({ action: z.literal("cancel-specialist"), jobId: z.string().uuid() }).strict(),
      ])
      .safeParse(raw);

    if (design.success && design.data.action === "cancel-specialist") {
      await cancelJevStageSpecialist(identity.ownerId, design.data.jobId);
      return json(await readJevSnapshot(identity.ownerId));
    }
    if (design.success) {
      const bundle =
        design.data.action === "retry-design"
          ? await retryJevStageDesign(identity.ownerId)
          : await cancelJevStageDesign(identity.ownerId, design.data.jobId);

      if (!bundle)
        return json({ error: "Wait for the current turn before changing the design." }, 409);
      scheduleJevStageDesign(identity, bundle.stage);

      return json(bundle);
    }

    const reset = z
      .object({ action: z.literal("reset") })
      .strict()
      .safeParse(raw);

    if (reset.success) {
      const bundle = await resetJevStage(lab.sbUserId);

      return json(bundle);
    }

    const parsed = JevStageTurnRequestSchema.safeParse(raw);

    if (!parsed.success) return json(invalidRequestBody("Invalid message", parsed.error), 400);

    return ndjsonStream(async (emit) => {
      let fresh = false;
      const bundle = await runJevStageTurn({
        ...identity,
        message: parsed.data.message,
        requestId: parsed.data.requestId,
        settings: parsed.data.settings,
        emit: (event) => {
          if (event.type === "done") fresh = !event.replayed;
          emit(event);
        },
        onStepBoundary: (boundary) => emit({ type: "step_boundary", ...boundary }),
      });

      if (fresh) {
        scheduleJevStageDesign(identity, bundle.stage);
        const stage = await recoverJevStageSpecialists(identity.ownerId, bundle.stage);
        scheduleJevStageSpecialists(identity, stage);
      }
    });
  } catch (error) {
    if (error instanceof StaleJevHead)
      return json({ error: "Stage changed. Refresh before deciding." }, 409);
    if (error instanceof JevStageTurnError) return json({ error: error.message }, error.status);

    return json({ error: "Jev Stage request failed" }, 500);
  }
}
