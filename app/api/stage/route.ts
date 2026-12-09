import { auth } from "@clerk/nextjs/server";
import { z } from "zod";
import { NextResponse } from "next/server";

import { ContinuityError } from "@/lib/continuity/store";
import { scheduleStageSubagents, recoverStaleStageSubagents } from "@/lib/stage/subagents";
import { runStageTurn, scheduleStageDesign, StageTurnError } from "@/lib/stage/turn";
import { getSupabaseUserIdCached } from "@/data/supabase/profile-id-cache";
import { invalidRequestBody } from "@/lib/api/client-safe-error";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";
import { designIsStale } from "@/lib/stage/design";
import { applyStageOperations, stageReservedRects, StageLayoutError } from "@/lib/stage/layout";
import { restoreStageLayout } from "@/lib/stage/restore";
import { checkStageLimit } from "@/lib/stage/limit";
import { readStagePayload, StagePayloadError } from "@/lib/stage/request";
import {
  emptyStageState,
  StageMutationSchema,
  StageTurnSchema,
  type StageState,
} from "@/lib/stage/schema";
import { ORGANIC_STAGE_VIEW } from "@/lib/stage/view-schema";
import {
  acquireStageLease,
  hasStageRequest,
  mutateStage,
  readStage,
  releaseStageLease,
} from "@/lib/stage/store";

export const maxDuration = 300;

const headers = { "Cache-Control": "private, no-store" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers });

async function identity() {
  const { userId } = await auth();

  if (!userId) return null;
  const profile = await getSupabaseUserIdCached(userId);

  if (profile.error || !profile.data) return null;

  return { clerkUserId: userId, ownerId: profile.data };
}

function errorStatus(error: unknown) {
  if (error instanceof ContinuityError) return json({ error: error.message }, error.status);
  if (error instanceof StageTurnError) return json({ error: error.message }, error.status);
  if (error instanceof StagePayloadError) return json({ error: error.message }, 413);
  if (error instanceof StageLayoutError) return json({ error: error.message }, 400);

  return json({ error: "Stage request failed" }, 500);
}

export async function GET(req: Request) {
  // The revision the caller already shows. When it is still current, the reply is that revision
  // alone instead of a full stage, which runs to hundreds of KB.
  const since = Number(new URL(req.url).searchParams.get("since"));

  try {
    const id = await identity();

    if (!id) return json({ error: "Unauthorized" }, 401);
    if (!(await checkStageLimit(id.ownerId))) return json({ error: "Too many requests" }, 429);
    let { state } = await readStage(id.ownerId);

    if (restoreStageLayout(state) !== state)
      state =
        (await mutateStage(id.ownerId, "layout", (current) => {
          const fixed = restoreStageLayout(current);

          return fixed === current ? null : fixed;
        })) ?? state;

    if (designIsStale(state)) {
      const recovered = await mutateStage(id.ownerId, "design-failed", (current) =>
        designIsStale(current)
          ? {
              ...current,
              design: {
                ...current.design!,
                status: "failed",
                error: "Design timed out. Retry when ready.",
              },
            }
          : null
      );

      state = recovered ?? (await readStage(id.ownerId)).state;
    }
    state = await recoverStaleStageSubagents(id.ownerId, state);
    scheduleStageSubagents(id, state);
    // Polling also resumes queued work after a prior invocation ended. The designer lease deduplicates workers.
    scheduleStageDesign(id, state);

    return json(since > 0 && state.revision === since ? { revision: since } : { state });
  } catch {
    return json({ error: "Could not load stage" }, 500);
  }
}

export async function PATCH(req: Request) {
  try {
    const id = await identity();

    if (!id) return json({ error: "Unauthorized" }, 401);
    if (!(await checkStageLimit(id.ownerId, true)))
      return json({ error: "Too many requests" }, 429);
    const parsed = StageMutationSchema.safeParse(await readStagePayload(req));

    if (!parsed.success) return json({ error: "Invalid layout request" }, 400);
    let conflict: StageState | null = null;
    const state = await mutateStage(id.ownerId, "layout", (current) => {
      if (current.revision !== parsed.data.revision) {
        conflict = current;

        return null;
      }

      return {
        ...current,
        widgets: applyStageOperations(
          current.widgets,
          parsed.data.operations,
          stageReservedRects(current)
        ),
      };
    });

    if (!state) return json({ error: "Stage changed", state: conflict }, 409);

    return json({ state });
  } catch (error) {
    return errorStatus(error);
  }
}

/**
 * A new, empty stage. Pieces, conversation, summary and queued work are cleared; a running designer
 * or specialist sees its job gone and stops within a second. Memories and the event history
 * (Activity) are kept. Holding the turn lease keeps a reply from landing on the cleared stage.
 */
async function resetStage(ownerId: string, requestId: string): Promise<StageState> {
  if (await hasStageRequest(ownerId, requestId)) return (await readStage(ownerId)).state;
  const lease = await acquireStageLease(ownerId, "turn");

  if (!lease)
    throw new StageTurnError("Organic is answering a message. Try again in a moment.", 409);
  try {
    return (
      (await mutateStage(
        ownerId,
        "reset",
        (current) => ({
          ...emptyStageState(),
          lastModel: current.lastModel,
          nextModel: current.nextModel,
          viewCommand: { id: requestId, target: ORGANIC_STAGE_VIEW },
        }),
        { requestId, deduplicate: true, lease }
      )) ?? (await readStage(ownerId)).state
    );
  } finally {
    await releaseStageLease(ownerId, lease);
  }
}

export async function POST(req: Request) {
  try {
    const id = await identity();

    if (!id) return json({ error: "Unauthorized" }, 401);
    if (!(await checkStageLimit(id.ownerId, true)))
      return json({ error: "Too many requests" }, 429);
    const raw = await readStagePayload(req);
    const retry = z
      .object({ action: z.literal("retry-design"), requestId: z.string().uuid() })
      .strict()
      .safeParse(raw);
    const reset = z
      .object({ action: z.literal("reset"), requestId: z.string().uuid() })
      .strict()
      .safeParse(raw);
    const parsed = StageTurnSchema.safeParse(raw);

    if (reset.success) return json({ state: await resetStage(id.ownerId, reset.data.requestId) });
    if (!retry.success && !parsed.success)
      return json(invalidRequestBody("Invalid message", parsed.error), 400);
    if (parsed.success) {
      const state = await runStageTurn(
        id,
        parsed.data.message,
        parsed.data.requestId,
        parsed.data.settings
      );

      return json({ state });
    }
    if (!retry.success) return json({ error: "Invalid message" }, 400);
    const requestId = retry.data.requestId;

    if (await hasStageRequest(id.ownerId, requestId))
      return json({ state: (await readStage(id.ownerId)).state });
    const lease = await acquireStageLease(id.ownerId, "turn");

    if (!lease)
      return json({ error: "The central agent is answering another message. Retry shortly." }, 409);
    try {
      if (await hasStageRequest(id.ownerId, requestId))
        return json({ state: (await readStage(id.ownerId)).state });
      const gate = await requirePlanBudget({ clerkUserId: id.clerkUserId, sbUserId: id.ownerId });

      if (gate) {
        gate.headers.set("Cache-Control", "private, no-store");

        return gate;
      }
      if (retry.success) {
        const state = await mutateStage(
          id.ownerId,
          "design-start",
          (current) => {
            if (!current.design || (current.design.status !== "failed" && !designIsStale(current)))
              return null;

            return {
              ...current,
              design: {
                id: requestId,
                status: "working",
                phase: "queued",
                startedAt: new Date().toISOString(),
                brief: current.design.brief,
              },
            };
          },
          { requestId, deduplicate: true, lease }
        );

        if (!state) return json({ error: "No design to retry" }, 409);
        scheduleStageDesign(id, state);

        return json({ state });
      }
    } finally {
      await releaseStageLease(id.ownerId, lease);
    }
  } catch (error) {
    return errorStatus(error);
  }
}
