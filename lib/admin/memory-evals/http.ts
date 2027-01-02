import "server-only";

import type { MemoryEvalStore } from "@/data/supabase/memory-evals";
import type { AdminContext } from "@/lib/admin/require-admin";
import type { MemoryEvalRun } from "@/lib/evals/memory/types";

import { z } from "zod";

import { EVAL_HISTORY_LENGTH, EVAL_QUESTION_LENGTH, summarizeRun } from "./contracts";

import { openMemoryEvalStore } from "@/data/supabase/memory-evals";
import { requireAdmin } from "@/lib/admin/require-admin";
import { readJsonWithLimit, RequestTooLargeError } from "@/lib/api/persona-owner";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";
import { isSameOriginRequest } from "@/lib/perf/request-guard";

export const EVAL_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: EVAL_HEADERS });
const denied = () => json({ error: "Admin access required." }, 403);
const unavailable = () => json({ error: "Evaluation storage unavailable." }, 503);
const invalid = () => json({ error: "Invalid evaluation request." }, 400);
const Launch = z.strictObject({
  mode: z.enum(["offline", "gateway"]).default("offline"),
  requestId: z.uuid(),
});
const Question = z.string().trim().min(1).max(EVAL_QUESTION_LENGTH);
const Ask = z.strictObject({
  question: Question,
  previousQuestions: z.array(Question).max(EVAL_HISTORY_LENGTH).default([]),
  index: z.number().int().nonnegative().optional(),
});

type RunParams = { params: Promise<{ id: string }> };

async function withAdmin(request: Request, handler: (store: MemoryEvalStore) => Promise<Response>) {
  try {
    const store = await openMemoryEvalStore();

    if (!store || !isSameOriginRequest(request)) return denied();
    if (
      request.method === "POST" &&
      request.headers.get("content-type")?.split(";")[0].trim() !== "application/json"
    )
      return json({ error: "JSON body required." }, 415);

    const result = await handler(store);

    // Artifacts, exports and even pending-run status can outlive the membership
    // check that admitted this request. Check the same identity before release.
    return (await stillAdmin(store.actor)) ? result : denied();
  } catch (error) {
    if (error instanceof RequestTooLargeError) return json({ error: "Request too large." }, 413);
    if (error instanceof SyntaxError) return invalid();

    return unavailable();
  }
}

async function admitModelUse(actor: AdminContext) {
  const gate = await requirePlanBudget(actor);

  if (gate) {
    gate.headers.set("Cache-Control", EVAL_HEADERS["Cache-Control"]);

    return gate;
  }
  const { checkLlmMessageLimit } = await import("@/lib/rate-limit/llm");
  const check = await checkLlmMessageLimit(actor.sbUserId);

  if (!check.success) return json({ error: "Too many requests. Try again later." }, 429);

  return null;
}

async function stillAdmin(actor: AdminContext) {
  const fresh = await requireAdmin();

  return fresh?.sbUserId === actor.sbUserId && fresh.clerkUserId === actor.clerkUserId;
}

export function listEvaluations(request: Request) {
  return withAdmin(request, async (store) => {
    const offset = new URL(request.url).searchParams.get("offset") ?? "0";

    if (!/^\d{1,7}$/.test(offset)) return invalid();

    return json(await store.list(Number(offset)));
  });
}

export function startEvaluation(request: Request) {
  return withAdmin(request, async (store) => {
    const parsed = Launch.safeParse(await readJsonWithLimit(request, 1024));

    if (!parsed.success) return invalid();
    const { mode, requestId } = parsed.data;

    if (mode === "gateway") {
      const gate = await admitModelUse(store.actor);

      if (gate) return gate;
    }
    const { claimed, record } = await store.reserve(mode, requestId);

    if (!claimed) {
      if (record) return json(record, record.status === "running" ? 202 : 200);

      return json(
        { error: "Another run is in progress. Refresh history before trying again." },
        409
      );
    }
    try {
      const { runMemoryEvaluation } = await import("@/lib/evals/memory/run");
      const run = await runMemoryEvaluation({
        id: record.id,
        mode,
        actor: mode === "gateway" ? store.actor : undefined,
        signal: request.signal,
      });
      const saved = await store.finish(record.id, mode, run);

      return json(saved, 201);
    } catch {
      // A lost response after a successful write cannot downgrade a terminal row.
      await store.finish(record.id, mode, null).catch(() => null);

      return json({ error: "Run interrupted or unavailable. Check history before retrying." }, 503);
    }
  });
}

function withRun(
  request: Request,
  context: RunParams,
  handler: (run: MemoryEvalRun, actor: AdminContext) => Promise<Response>
) {
  return withAdmin(request, async (store) => {
    const { id } = await context.params;

    if (!z.uuid().safeParse(id).success) return invalid();
    const result = await store.read(id);

    if (!result) return json({ error: "Run not found." }, 404);
    if (!result.run)
      return json({ error: "This run has no results yet.", status: result.record.status }, 409);

    return handler(result.run, store.actor);
  });
}

export function readEvaluation(request: Request, context: RunParams) {
  return withRun(request, context, async (run) => json(summarizeRun(run)));
}

export function readEvaluationArtifact(
  request: Request,
  context: { params: Promise<{ id: string; index: string }> }
) {
  return withRun(request, context, async (run) => {
    const { index } = await context.params;

    if (!/^(0|[1-9]\d{0,2})$/.test(index)) return invalid();
    const artifact = run.cases[Number(index)];

    if (!artifact) return json({ error: "Artifact not found." }, 404);

    return json({ id: run.id, index: Number(index), artifact });
  });
}

export function exportEvaluation(request: Request, context: RunParams) {
  return withRun(request, context, async (run) =>
    Response.json(run, {
      headers: {
        ...EVAL_HEADERS,
        "Content-Disposition": `attachment; filename="memory-evaluation-${run.id}.json"`,
      },
    })
  );
}

export function askEvaluation(request: Request, context: RunParams) {
  return withRun(request, context, async (run, actor) => {
    const parsed = Ask.safeParse(await readJsonWithLimit(request, 20_000));

    if (!parsed.success) return invalid();
    const input = parsed.data;

    if (input.index !== undefined && !run.cases[input.index]) return invalid();
    const gate = await admitModelUse(actor);

    if (gate) return gate;
    try {
      const { answerEvaluationQuestion } = await import("./ask");

      if (!(await stillAdmin(actor))) return denied();
      const reply = await answerEvaluationQuestion({ run, actor, input, signal: request.signal });

      return json({ id: run.id, reply });
    } catch {
      return json({ error: "Organic could not answer from this run. Try again later." }, 503);
    }
  });
}
