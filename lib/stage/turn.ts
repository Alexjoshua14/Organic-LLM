import "server-only";

import { after } from "next/server";

import { placeStageArtifacts } from "./artifacts";
import { assignStageSubagents } from "./subagent-state";
import { scheduleStageSubagents } from "./subagents";
import { StageLayoutError } from "./layout";
import { generateStageTurn, modelForTier, StageGenerationError } from "./agent";
import { runStageDesign } from "./design";
import { STAGE_MAX_PENDING_DESIGNS, type StageState, type StageTurnSettings } from "./schema";
import {
  acquireStageLease,
  hasStageRequest,
  mutateStage,
  readStage,
  releaseStageLease,
} from "./store";
import { stageNavigation, resolveStageView } from "./views";
import { fileStageCaptures, placeStageRecall, type StageCapture } from "./knowledge";
import { recallStageMemories, rememberStageCaptures } from "./memory";

import { memoryPermit, memoryStillCurrent } from "@/lib/memory/lifecycle/authority";
import { compileContinuity } from "@/lib/continuity/sources";
import { checkLlmMessageLimit } from "@/lib/rate-limit/llm";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";

export class StageTurnError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
  }
}

// A reply longer than a couple of sentences is an answer, and answers belong on the stage.
const STAGE_REPLY_ON_STAGE_CHARS = 320;

export function scheduleStageDesign(
  id: { ownerId: string; clerkUserId: string },
  state: StageState
) {
  const job = state.design;

  if (job?.status === "working" || job?.status === "canceling")
    after(() => runStageDesign({ ...id, jobId: job.id, base: state, brief: job.brief }));
}

/** A full stage must not lose a thought: it stays readable in the reply instead. */
function keepUnfiledInReply(state: StageState, messageId: string, unfiled: StageCapture[]) {
  const note = `\n\nThere wasn’t room on the stage to file these yet:\n${unfiled
    .map((capture) => `- ${capture.collection}: ${capture.text}`)
    .join("\n")}`;

  return {
    ...state,
    messages: state.messages.map((message) =>
      message.id === messageId
        ? { ...message, text: `${message.text}${note}`.slice(0, 8000) }
        : message
    ),
  };
}

/** Text and voice share the same lease, idempotency, budget, history and designer queue. */
export async function runStageTurn(
  id: { ownerId: string; clerkUserId: string },
  message: string,
  requestId: string,
  settings?: StageTurnSettings
): Promise<StageState> {
  if (await hasStageRequest(id.ownerId, requestId)) return (await readStage(id.ownerId)).state;
  // Navigation is authenticated/rate-limited upstream, but never needs a model or generation lease.
  const { state: navigationBase } = await readStage(id.ownerId);
  const navigation = stageNavigation(message, navigationBase);

  if (navigation) {
    const navigated = await mutateStage(
      id.ownerId,
      "view",
      (current) => {
        const target = resolveStageView(current, navigation);

        if (!target) throw new StageTurnError("That view is no longer available.", 409);
        const presentation = settings?.presentation ?? current.presentation;

        return {
          ...current,
          ...(presentation
            ? { presentation: { ...presentation, view: target, page: 0, reading: false } }
            : {}),
          viewCommand: { id: requestId, target },
        };
      },
      { requestId, deduplicate: true }
    );

    return navigated ?? (await readStage(id.ownerId)).state;
  }
  const lease = await acquireStageLease(id.ownerId, "turn");

  if (!lease)
    throw new StageTurnError("The central agent is answering another message. Retry shortly.", 409);
  try {
    if (await hasStageRequest(id.ownerId, requestId)) return (await readStage(id.ownerId)).state;
    const gate = await requirePlanBudget({ clerkUserId: id.clerkUserId, sbUserId: id.ownerId });

    if (gate) throw new StageTurnError("Your plan budget is exhausted.", gate.status);
    const permit = await memoryPermit(id.ownerId, settings?.memory !== false);
    const { state: base } = await readStage(id.ownerId);
    const limited = await checkLlmMessageLimit(id.ownerId);

    if (!limited.success) throw new StageTurnError(limited.error ?? "Too many messages", 429);
    // Freeze the selected reference/revision for this accepted turn; later selection changes
    // cannot alter this model input or its canonical message attribution.
    const addedContext = settings?.continuity
      ? await compileContinuity(id.ownerId, settings.continuity, "stage")
      : null;
    let result;

    try {
      result = await generateStageTurn({
        ...id,
        state: base,
        message,
        settings: { ...settings, memory: !!permit },
        memoryGeneration: permit?.generation ?? null,
        addedContext: addedContext?.text,
      });
    } catch (error) {
      if (error instanceof StageGenerationError) {
        await mutateStage(
          id.ownerId,
          "turn-failed",
          (current) => ({ ...current, lastModel: error.model }),
          {
            requestId,
            usage: error.usage,
            call: { operation: "turn", model: error.model, outcome: "failed" },
          }
        );
      }
      throw error;
    }
    // The user watches the stage, not the transcript. A substantive answer the model kept to the
    // reply still goes onto the stage, so it is never visible only in Conversation.
    const brief =
      result.designBrief ??
      (!result.view && !result.subagents?.length && result.reply.length > STAGE_REPLY_ON_STAGE_CHARS
        ? `Present this answer on the stage, as pieces that show it best (a new topic unless it continues the pieces already shown):\n${result.reply.slice(0, 1800)}`
        : null);
    const job = brief ? { id: crypto.randomUUID(), brief } : null;
    const selectedView = resolveStageView(base, result.view);

    if (result.view && !selectedView)
      throw new StageTurnError("The requested view is no longer available.", 409);
    // Memory is opt-out on Stage: its job is to remember on the user's behalf.
    const memoryEnabled = !!permit && (await memoryStillCurrent(id.ownerId, permit));
    const hasKnowledge = result.captures.length > 0 || (!!result.recall && memoryEnabled);

    if (selectedView && !job && !result.subagents?.length && !hasKnowledge) {
      const navigated = await mutateStage(
        id.ownerId,
        "view",
        (current) => {
          const target = resolveStageView(current, selectedView);

          if (!target) throw new StageTurnError("That view is no longer available.", 409);
          const presentation = settings?.presentation ?? current.presentation;

          return {
            ...current,
            lastModel: result.model,
            ...(presentation
              ? { presentation: { ...presentation, view: target, page: 0, reading: false } }
              : {}),
            viewCommand: { id: requestId, target },
          };
        },
        {
          requestId,
          deduplicate: true,
          lease,
          usage: result.usage,
          call: { operation: "turn", model: result.model, outcome: "complete" },
        }
      );

      return navigated ?? (await readStage(id.ownerId)).state;
    }
    let filedCaptures: StageCapture[] = [];
    const assistantId = crypto.randomUUID();
    const state = await mutateStage(
      id.ownerId,
      "turn",
      (current) => {
        const queueFull =
          !!job && !!current.design && current.pendingDesigns.length >= STAGE_MAX_PENDING_DESIGNS;
        let assigned = current;
        let delegationNote = "";

        try {
          assigned = assignStageSubagents(current, result.subagents ?? [], settings);
          const started =
            (assigned.subagents ?? []).filter((agent) => agent.status === "queued").length -
            (current.subagents ?? []).filter((agent) => agent.status === "queued").length;

          if ((result.subagents?.length ?? 0) > Math.max(0, started))
            delegationNote =
              "\n\nOnly two specialists can work at once. Ask for any remaining goals once a slot is free.";
        } catch (error) {
          if (!(error instanceof StageLayoutError)) throw error;
          delegationNote =
            "\n\nMake room below Organic before starting specialists. No subagents were started.";
        }
        const reply = queueFull
          ? `${result.reply}\n\nThe designer queue is full. Please ask for this arrangement again after a design finishes.`
          : result.reply;
        const design =
          job && !current.design
            ? {
                ...job,
                status: "working" as const,
                phase: "queued" as const,
                startedAt: new Date().toISOString(),
              }
            : current.design;

        const placed = placeStageArtifacts(
          {
            ...assigned,
            ...(settings?.presentation
              ? {
                  presentation: {
                    ...settings.presentation,
                    view: selectedView ?? settings.presentation.view,
                    ...(selectedView ? { page: 0, reading: false } : {}),
                  },
                }
              : {}),
            ...(selectedView ? { viewCommand: { id: requestId, target: selectedView } } : {}),
            messages: [
              ...current.messages,
              {
                id: requestId,
                role: "user" as const,
                text: message,
                ...(addedContext ? { contextBinding: addedContext.binding } : {}),
              },
              {
                ...(addedContext ? { contextBinding: addedContext.binding } : {}),
                id: assistantId,
                role: "assistant" as const,
                text: `${reply}${delegationNote}`.slice(0, 8000),
              },
            ].slice(-24),
            summary: result.summary,
            lastModel: result.model,
            nextModel: modelForTier(result.nextTier),
            design,
            pendingDesigns:
              job && current.design && !queueFull
                ? [...current.pendingDesigns, job]
                : current.pendingDesigns,
          },
          result.reply,
          "Organic"
        );
        const filing = fileStageCaptures(placed, result.captures);

        filedCaptures = filing.filed;

        return filing.unfiled.length
          ? keepUnfiledInReply(filing.state, assistantId, filing.unfiled)
          : filing.state;
      },
      {
        requestId,
        deduplicate: true,
        usage: result.usage,
        lease,
        call: { operation: "turn", model: result.model, outcome: "complete" },
      }
    );
    const latest = state ?? (await readStage(id.ownerId)).state;

    if (state && permit && memoryEnabled && filedCaptures.length) {
      const captures = filedCaptures;

      after(() => rememberStageCaptures(id.ownerId, captures, permit.generation, requestId));
    }

    scheduleStageDesign(id, latest);
    scheduleStageSubagents(id, latest);

    // Only the immediate UI response may contain Recall. Never copy the results
    // into a saved event, a designer's input, or a specialist's delayed work.
    if (state && result.recall && permit && memoryEnabled) {
      const recalled = await recallStageMemories(id.ownerId, result.recall, permit.generation);

      if (recalled) return placeStageRecall(latest, result.recall, recalled);
    }

    return latest;
  } finally {
    await releaseStageLease(id.ownerId, lease);
  }
}
