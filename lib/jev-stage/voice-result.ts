import type { JevStageBundle } from "./schema";

import { usedSavedMemory } from "./memory-boundary";
import { STAGE_REST_SUFFIX } from "./stage-presentation";

/**
 * Design progress for this request only: another turn's job never speaks for this one. A design
 * being canceled reads as none; the voice has nothing true to promise about it.
 */
export type JevVoiceDesignStatus = "queued" | "working" | "failed" | null;

/** What `stage_turn` hands the Realtime voice. The voice prompt names these fields. */
export type JevVoiceToolResult = {
  ok: true;
  /** The line under Organic, clipped once substance goes to Stage. */
  reply: string;
  /** The unclipped answer, when it says more than `reply`. */
  answer?: string;
  /** The model's own designer brief for this request: facts to narrate, written for layout. */
  stageDetail?: string;
  approvalPending: boolean;
  designStatus: JevVoiceDesignStatus;
  /** Display names of specialists this request dispatched. */
  specialists?: string[];
};

const VIEW_LINES: Record<string, string> = {
  organic: "I switched the Stage to the conversation view.",
  overview: "I switched the Stage to the overview.",
};

function designStatusFor(stage: JevStageBundle["stage"], requestId: string): JevVoiceDesignStatus {
  if (stage.design?.id === requestId) {
    if (stage.design.status === "canceling") return null;

    return stage.design.phase === "queued" ? "queued" : stage.design.status;
  }

  return stage.pendingDesigns.some((job) => job.id === requestId) ? "queued" : null;
}

function specialistNames(bundle: JevStageBundle, ids: readonly string[] | undefined): string[] {
  if (!ids?.length) return [];
  const names = ids.flatMap((id) => {
    const name = bundle.stage.subagents?.find((agent) => agent.id === id)?.name;

    return name ? [name] : [];
  });

  if (names.length === ids.length) return names;

  return [
    ...names,
    `${ids.length - names.length} more specialist${ids.length - names.length === 1 ? "" : "s"}`,
  ];
}

/**
 * Builds `stage_turn`'s result for one voice request from the saved bundle. Reads the turn's
 * insight by request id, so a repeated call for the same utterance gets the same result.
 */
export function jevVoiceToolResult(args: {
  bundle: JevStageBundle;
  requestId: string;
  approvalPending: boolean;
}): JevVoiceToolResult {
  const { bundle, requestId } = args;
  const index = bundle.stage.messages.findIndex((message) => message.id === requestId);
  const stored =
    index < 0
      ? undefined
      : bundle.stage.messages
          .slice(index + 1)
          .find((message) => message.role === "assistant" && !message.author)?.text;
  const insight = bundle.insights.find((item) => item.turnId === requestId);

  if (insight && usedSavedMemory(insight)) {
    return {
      ok: true,
      reply: "Saved memory is unavailable in Jev Stage.",
      approvalPending: args.approvalPending,
      designStatus: null,
    };
  }
  const designStatus = designStatusFor(bundle.stage, requestId);
  const specialists = specialistNames(bundle, insight?.specialistIds);
  const view = bundle.stage.viewCommand?.id === requestId ? bundle.stage.viewCommand.target : null;
  const answer = insight?.voiceSource?.answer?.trim() || undefined;
  const stageDetail = insight?.voiceSource?.stageBrief?.trim() || undefined;

  // Every fallback is a true, speakable statement: no ids, no claimed result the turn didn't have.
  const reply =
    stored ??
    (view
      ? (VIEW_LINES[view.kind] ?? "I opened that on the Stage.")
      : designStatus
        ? "I'm putting that on the Stage now."
        : specialists.length
          ? `I've asked ${specialists.join(" and ")} to work on it.`
          : "Jev finished without a reply.");

  const withAnswer = Boolean(answer && answer !== reply.trim());

  return {
    ok: true,
    // The voice narrates `answer`; the clipped line's "put the rest on Stage" would claim a
    // design that may still be queued.
    reply:
      withAnswer && reply.endsWith(STAGE_REST_SUFFIX)
        ? reply.slice(0, -STAGE_REST_SUFFIX.length)
        : reply,
    ...(withAnswer ? { answer } : {}),
    ...(stageDetail ? { stageDetail } : {}),
    approvalPending: args.approvalPending,
    designStatus,
    ...(specialists.length ? { specialists } : {}),
  };
}
