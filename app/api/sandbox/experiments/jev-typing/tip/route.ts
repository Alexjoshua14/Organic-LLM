import { jevTypingServerDeps } from "@/lib/experiments/jev-typing/server-deps";
import { handleJevTip } from "@/lib/experiments/jev-typing/tips/handler";

export const maxDuration = 10;

const deps = jevTypingServerDeps("/api/sandbox/experiments/jev-typing/tip");

/**
 * POST /api/sandbox/experiments/jev-typing/tip
 *
 * Lab endpoint (COA-924): should this typing tip show now? Jev answers one yes/no question with
 * a confidence. Events-only tips never receive the draft.
 */
export async function POST(req: Request) {
  return handleJevTip(req, deps);
}
