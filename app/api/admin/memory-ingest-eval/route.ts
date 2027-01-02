import { NextResponse } from "next/server";
import { z } from "zod";

import { requireAdmin } from "@/lib/admin/require-admin";
import {
  distillCandidateFromTurns,
  scoreIngestOutputDeterministic,
} from "@/lib/memory/ingest-quality";
import { recordMemoryEvent } from "@/lib/memory/quality-events";
import { readJsonWithLimit } from "@/lib/api/persona-owner";
import { isSameOriginRequest } from "@/lib/perf/request-guard";
import {
  MEMORY_INGEST_GOLDEN_CASES,
  getMemoryIngestGoldenCase,
} from "@/test-data/memory-ingest-golden";
import { requirePlanBudget } from "@/lib/api/plan-budget-gate";

export const maxDuration = 120;

const headers = { "Cache-Control": "private, no-store" };
const BodySchema = z.strictObject({
  caseIds: z.array(z.string().max(120)).max(100).optional(),
  dryRun: z.literal(true).optional(),
});

type EvalCaseResult = {
  id: string;
  passed: boolean;
  charCount: number;
  missingFacts: string[];
  antiPatternHits: string[];
};

export async function POST(req: Request) {
  const admin = await requireAdmin();

  if (!admin || !isSameOriginRequest(req)) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403, headers });
  }

  const planGate = await requirePlanBudget({
    clerkUserId: admin.clerkUserId,
    sbUserId: admin.sbUserId,
  });

  if (planGate) return planGate;

  // The historical "live" mode searched the administrator's personal memory on missing input.
  const parsed = BodySchema.safeParse(await readJsonWithLimit(req, 16_384).catch(() => null));

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Only fictional dry runs are supported." },
      { status: 400, headers }
    );
  }
  const body = parsed.data;
  const cases = body.caseIds?.length
    ? body.caseIds
        .map((id) => getMemoryIngestGoldenCase(id))
        .filter((c): c is NonNullable<typeof c> => Boolean(c))
    : MEMORY_INGEST_GOLDEN_CASES;

  const results: EvalCaseResult[] = [];

  for (const golden of cases) {
    const candidate = distillCandidateFromTurns(golden.turns);
    const score = scoreIngestOutputDeterministic(golden.id, candidate, golden);

    results.push({
      id: golden.id,
      passed: score.passed,
      charCount: score.charCount,
      missingFacts: score.missingFacts,
      antiPatternHits: score.antiPatternHits,
    });
  }

  const passed = results.filter((r) => r.passed).length;
  const avgCharCount =
    results.reduce((sum, r) => sum + r.charCount, 0) / Math.max(1, results.length);

  await recordMemoryEvent({
    userId: admin.sbUserId,
    event: "eval_run",
    source: "eval",
    metadata: {
      dryRun: true,
      total: results.length,
      passed,
      failed: results.length - passed,
      avgCharCount: Math.round(avgCharCount),
    },
  });

  return NextResponse.json(
    {
      mode: "dry",
      total: results.length,
      passed,
      failed: results.length - passed,
      avgCharCount: Math.round(avgCharCount),
      at: new Date().toISOString(),
      results,
    },
    { headers }
  );
}
