import { requireLlmChatActor } from "@/lib/api/chat-llm-gate";
import { createThreadTuningStartersHandler } from "@/lib/thread-tuning/intake";
import { liveThreadTuningDeps } from "@/lib/thread-tuning/live-deps";

export const maxDuration = 20;

const handler = createThreadTuningStartersHandler({
  ...liveThreadTuningDeps,
  requireActor: () => requireLlmChatActor({ planBudget: false }),
});

/** POST /api/chat/[id]/tuning/starters — tailored starters for the intent or persona panel. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;

  return handler(req, id);
}
