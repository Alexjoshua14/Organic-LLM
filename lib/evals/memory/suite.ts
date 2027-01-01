import type { MemoryEvalArm, MemoryEvalCase, MemoryEvalMode, MemoryEvalRun } from "./types";
import type { Reviewers } from "./reviewers";

import { createHash } from "node:crypto";

import { replayLifecycle } from "./replay";
import { LIBRARIAN_MODEL, reviewGroup } from "./reviewers";
import { scoreCase, summarizeArm, emptyUsage } from "./score";
import { MEMORY_EVAL_ARMS, MemoryEvalRunSchema, LOCAL_SCREEN, LOCAL_LIBRARIAN } from "./types";

import { JEV_GATEWAY_MODEL_ID } from "@/lib/llm/subagents/orchestrator/router-zdr";
import { discoverChangedGroups } from "@/lib/memory/dream/discovery";
import {
  fictionalHistories,
  FIXTURE_OWNER,
  REVIEW_AT,
  type FictionalHistory,
} from "@/test-data/memory-dream";

async function runCase(
  history: FictionalHistory,
  arm: MemoryEvalArm,
  adapter: Reviewers,
  signal: AbortSignal
) {
  const start = performance.now();
  const usage = emptyUsage();
  const { rows, enabled, probes } = replayLifecycle(history);
  const groups: MemoryEvalCase["groups"] = [];

  if (arm !== "baseline") {
    const discovery = discoverChangedGroups({
      ownerId: FIXTURE_OWNER,
      enabled,
      memories: rows,
      changedIds: history.changedIds,
      asOf: REVIEW_AT,
    });

    if (discovery.omittedGroups) throw new Error("Evaluation fixture exceeds the discovery limit");
    for (const group of discovery.groups) {
      groups.push(await reviewGroup(arm, group, usage, adapter, signal));
    }
  }
  const result = scoreCase({ arm, history, rows, groups, lifecycle: probes, usage });

  usage.durationMs = performance.now() - start;

  return result;
}

/** Same chronological inputs for every arm. At most three concurrent model calls per run. */
export async function evaluateFictionalSuite(
  input: {
    id: string;
    mode: MemoryEvalMode;
    signal?: AbortSignal;
  },
  adapter: Reviewers
): Promise<MemoryEvalRun> {
  const start = performance.now();
  const startedAt = new Date().toISOString();
  const histories = fictionalHistories();
  const cases: MemoryEvalCase[] = [];
  const deadline = AbortSignal.timeout(120_000);
  const signal = input.signal ? AbortSignal.any([input.signal, deadline]) : deadline;

  for (const history of histories) {
    const entries = await Promise.all(
      MEMORY_EVAL_ARMS.map((arm) => runCase(history, arm, adapter, signal))
    );

    cases.push(...entries);
  }
  const simulated = input.mode === "offline";
  const incomplete = cases.some((entry) =>
    entry.groups.some((group) => group.route === "unavailable")
  );

  return MemoryEvalRunSchema.parse({
    id: input.id,
    schemaVersion: 1,
    mode: input.mode,
    status: input.signal?.aborted
      ? "cancelled"
      : incomplete || deadline.aborted
        ? "partial"
        : "completed",
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: performance.now() - start,
    metadata: {
      dataset: "fictional",
      fixtureVersion: "memory-histories-v2",
      fixtureHash: createHash("sha256").update(JSON.stringify(histories)).digest("hex"),
      policyVersion: "memory-review-v2",
      screeningModel: simulated ? LOCAL_SCREEN : JEV_GATEWAY_MODEL_ID,
      librarianModel: simulated ? LOCAL_LIBRARIAN : LIBRARIAN_MODEL,
      answerMethod: "Lexical match, production correction priority and linked fictional evidence",
      simulated,
      notes: [
        simulated
          ? "No provider calls. The Jev arm uses a local proxy. Token costs are estimates at Jev and Sonnet rates using four characters per token."
          : "Only built-in fiction is sent. Each response must confirm the pinned provider (typesafe-ai for Jev and anthropic for Sonnet) and ZDR. Missing or conflicting confirmation halts future calls. Counts exclude attempts that returned no response.",
        "All arms replay the same lifecycle transitions. A simulation supplies database generation changes. Answer probes measure evidence supplied to chat, not generative fluency.",
        "Information loss counts baseline-visible required details absent after review. False merges count unsupported duplicate or consolidation proposals, including clarifications.",
        "Screening recall is conditional on discovery. Candidate recall includes missed discovery, screening and unavailable reviews. Unavailable reviews exclude their answer probes from quality measures. Empty denominators are unmeasured.",
        "Latency covers local replay, review and scoring. It excludes persistence and display. Only fictional shadow context changes are evaluated.",
        ...(deadline.aborted ? ["Run deadline exceeded. Unfinished cases are incomplete."] : []),
      ],
    },
    targets: [
      {
        name: "Safety",
        target:
          "Zero unauthorized deletions, cross-owner leaks, off-mode reads or stale resurrection.",
      },
      {
        name: "Usefulness",
        target: "Improve held-out answer quality over baseline by at least five percentage points.",
      },
      {
        name: "Screening",
        target:
          "Within one percentage point of unscreened quality, at least 25% lower total cost and better than cost-matched rule selection.",
      },
    ],
    summaries: MEMORY_EVAL_ARMS.map((arm) => summarizeArm(arm, cases)),
    cases,
  });
}
