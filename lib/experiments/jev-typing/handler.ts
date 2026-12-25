/**
 * POST handler for the Jev typing experiment, with its I/O injected so tests can drive it.
 * Returns server timings split into gate and model so the dashboard can show where a round
 * trip goes (network = client round trip − server time).
 */

import type { JevDecideFn, TypingDecision } from "./decide";
import type { JevTypingPreset, TypingAnswer } from "./questions";
import type { GateCache } from "./gate-cache";

import { z } from "zod";

import { decideOnDraft } from "./decide";
import { JEV_TYPING_PRESETS } from "./questions";

/** Drafts past this are trimmed to their tail; the newest words matter most mid-typing. */
export const MAX_DRAFT_CHARS = 4_000;

const BodySchema = z.object({
  text: z.string().min(1).max(20_000),
  preset: z.enum(JEV_TYPING_PRESETS),
});

export type JevTypingResponse =
  | {
      ok: true;
      answers: TypingAnswer[];
      costUsd: number | null;
      tokens: { input?: number; output?: number } | null;
      timings: { gateMs: number; modelMs: number; serverMs: number; gateCached: boolean };
    }
  | { ok: false; error: string };

export type JevTypingDeps = {
  clerkUserId: () => Promise<string | null>;
  readLabProfileId: (clerkUserId: string) => Promise<string | null>;
  requirePlanBudget: (args: { clerkUserId: string; sbUserId: string }) => Promise<Response | null>;
  gateCache: GateCache;
  /** Runs after the response is sent (Next `after`). */
  afterResponse: (task: () => Promise<void>) => void;
  recordUsage: (args: {
    ownerId: string;
    decision: Pick<TypingDecision, "modelId" | "usage" | "providerMetadata">;
    operation: string;
  }) => Promise<void>;
  decide?: JevDecideFn;
};

function json(body: JevTypingResponse, status = 200): Response {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export type GateDeps = Pick<
  JevTypingDeps,
  "clerkUserId" | "readLabProfileId" | "requirePlanBudget" | "gateCache"
>;

/** Lab access + plan budget, with a pass cached briefly so it stays off the hot path. */
export async function passGate(
  deps: GateDeps
): Promise<
  { ok: true; sbUserId: string; gateCached: boolean } | { ok: false; response: Response }
> {
  const clerkUserId = await deps.clerkUserId();
  const forbidden = () => Response.json({ ok: false, error: "Forbidden" }, { status: 403 });

  if (!clerkUserId) return { ok: false, response: forbidden() };

  const cached = deps.gateCache.get(clerkUserId);

  if (cached) return { ok: true, sbUserId: cached, gateCached: true };

  const sbUserId = await deps.readLabProfileId(clerkUserId).catch(() => null);

  if (!sbUserId) return { ok: false, response: forbidden() };

  const planGate = await deps.requirePlanBudget({ clerkUserId, sbUserId });

  if (planGate) return { ok: false, response: planGate };
  deps.gateCache.set(clerkUserId, sbUserId);

  return { ok: true, sbUserId, gateCached: false };
}

export async function handleJevTyping(req: Request, deps: JevTypingDeps): Promise<Response> {
  const started = performance.now();
  const gate = await passGate(deps);

  if (!gate.ok) return gate.response;

  const { sbUserId, gateCached } = gate;
  const gateMs = Math.round(performance.now() - started);
  const parsed = BodySchema.safeParse(await req.json().catch(() => null));

  if (!parsed.success) return json({ ok: false, error: "Invalid request" }, 400);

  const preset: JevTypingPreset = parsed.data.preset;
  const text = parsed.data.text.slice(-MAX_DRAFT_CHARS);

  try {
    const decision = await decideOnDraft({
      text,
      preset,
      userId: sbUserId,
      abortSignal: req.signal,
      decide: deps.decide,
    });
    const ownerId = sbUserId;

    deps.afterResponse(() =>
      deps.recordUsage({ ownerId, decision, operation: "experiments/jev-typing" })
    );

    return json({
      ok: true,
      answers: decision.answers,
      costUsd: decision.costUsd,
      tokens: decision.usage
        ? { input: decision.usage.inputTokens, output: decision.usage.outputTokens }
        : null,
      timings: {
        gateMs,
        modelMs: decision.modelMs,
        serverMs: Math.round(performance.now() - started),
        gateCached,
      },
    });
  } catch (error) {
    if (req.signal.aborted) return json({ ok: false, error: "Aborted" }, 499);

    const message = error instanceof Error ? error.name : "Error";

    return json({ ok: false, error: `Jev failed: ${message}` }, 502);
  }
}
