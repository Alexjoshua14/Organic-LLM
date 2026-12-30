import { handleJevTyping } from "@/lib/experiments/jev-typing/handler";
import { jevTypingServerDeps } from "@/lib/experiments/jev-typing/server-deps";

export const maxDuration = 10;

const deps = jevTypingServerDeps("/api/sandbox/experiments/jev-typing");

/**
 * POST /api/sandbox/experiments/jev-typing
 *
 * Lab endpoint (COA-924): one Jev decision about a composer draft. ZDR forced; usage recorded
 * after the response so it stays off the latency path.
 */
export async function POST(req: Request) {
  return handleJevTyping(req, deps);
}
