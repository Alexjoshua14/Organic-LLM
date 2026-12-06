import "server-only";

import { createHash } from "node:crypto";

import { requireLabAccess } from "@/lib/admin/lab-access";
import type { SpeakToolExecuteResult } from "@/lib/speak/execute-speak-tool";
import type { StageTurnSettings } from "@/lib/stage/schema";

import { listJevApprovals } from "./approvals";
import { scheduleJevStageDesign } from "./design";
import { checkJevStageLimit } from "./limit";
import { scheduleJevStageSpecialists } from "./specialists";
import { JevStageTurnError, runJevStageTurn } from "./turn";

export async function runJevSpeakTurn(args: {
  ownerId: string;
  clerkUserId: string;
  sessionId: string;
  callId: string;
  message: string;
  utterance?: { id: string; text: string } | null;
  settings?: StageTurnSettings;
}): Promise<SpeakToolExecuteResult> {
  try {
    const lab = await requireLabAccess();

    if (lab?.sbUserId !== args.ownerId)
      throw new JevStageTurnError("Jev Stage requires lab access.", 403);
    if (!(await checkJevStageLimit(args.ownerId, true))) {
      throw new JevStageTurnError("Too many Jev Stage requests. Try again shortly.", 429);
    }
    // Multiple model calls in response to the same utterance share an admission id.
    const hash = createHash("sha256")
      .update(`${args.sessionId}:${args.utterance?.id ?? args.callId}`)
      .digest("hex");
    const requestId = `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
    const identity = { ownerId: args.ownerId, clerkUserId: args.clerkUserId };
    const bundle = await runJevStageTurn({
      ...identity,
      requestId,
      message: args.utterance?.text ?? args.message,
      // Model-generated paraphrases alone cannot authorize a routine write.
      userRequest: args.utterance?.text ?? "",
      settings: { ...args.settings, speechFriendly: true },
      emit: () => undefined,
    });
    scheduleJevStageDesign(identity, bundle.stage);
    scheduleJevStageSpecialists(identity, bundle.stage);
    const approvals = await listJevApprovals(args.ownerId);
    const index = bundle.stage.messages.findIndex((message) => message.id === requestId);
    const reply =
      index < 0
        ? undefined
        : bundle.stage.messages
            .slice(index + 1)
            .find((message) => message.role === "assistant" && !message.author)?.text;
    const view = bundle.stage.viewCommand?.id === requestId ? bundle.stage.viewCommand : null;

    return {
      ok: true,
      modelResult: {
        ok: true,
        reply: reply ?? (view ? "I switched the Stage view." : "The Jev Stage is up to date."),
        approvalPending: approvals.length > 0,
        designStatus: bundle.stage.design?.status ?? null,
      },
      clientEffects: [{ type: "jev_stage_changed" }],
    };
  } catch (cause) {
    const error =
      cause instanceof JevStageTurnError
        ? cause.message
        : "Jev Stage could not finish the request.";

    return {
      ok: false,
      error,
      modelResult: { ok: false, error },
      clientEffects: [{ type: "jev_stage_changed" }],
    };
  }
}
