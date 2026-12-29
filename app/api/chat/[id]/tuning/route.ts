import { requireLlmChatActor } from "@/lib/api/chat-llm-gate";
import { createThreadTuningHandler } from "@/lib/thread-tuning/intake";
import { liveThreadTuningDeps } from "@/lib/thread-tuning/live-deps";
import { signThreadTuningToken, verifyThreadTuningToken } from "@/lib/thread-tuning/token";

export const maxDuration = 30;

const handler = createThreadTuningHandler({
  ...liveThreadTuningDeps,
  requireActor: () => requireLlmChatActor({ planBudget: false }),
  sign: (params) => signThreadTuningToken(params),
  verifyPersona: ({ token, threadId, ownerId }) =>
    verifyThreadTuningToken({ token, kind: "persona", threadId, ownerId }),
});

/**
 * POST /api/chat/[id]/tuning — thread tuning intake (intent or persona). Scan, Jev review,
 * sandboxed escalation when flagged, then a signed token the client keeps for this thread.
 * See lib/thread-tuning/types.ts.
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return handler(req, id);
}
