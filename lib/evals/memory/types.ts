import { z } from "zod";

import { DreamProposalSchema, DreamProposalTypeSchema } from "@/lib/memory/dream/types";

export const MEMORY_EVAL_ARMS = ["baseline", "unscreened", "deterministic", "jev"] as const;
const Arm = z.enum(MEMORY_EVAL_ARMS);
const Mode = z.enum(["offline", "gateway"]);
const Count = z.number().int().nonnegative();
const Amount = z.number().finite().nonnegative();
const Label = z.string().min(1).max(256);
const Text = z.string().max(2048);
const Metric = z
  .strictObject({ numerator: Count, denominator: Count })
  .refine(({ numerator, denominator }) => numerator <= denominator);

export const LOCAL_SCREEN = "Local screening simulation";
export const LOCAL_LIBRARIAN = "Local review rules";

/** Empty denominators mean no matching opportunities in that split. */
const Metrics = z.strictObject({
  discoveryRecall: Metric,
  screeningRecall: Metric,
  candidateRecall: Metric,
  falseMerges: Metric,
  informationLoss: Metric,
  correctionConsistency: Metric,
  forgettingConsistency: Metric,
  reversalConsistency: Metric,
  answerQuality: Metric,
  regressions: Metric,
});

const Usage = z.strictObject({
  verifiedCalls: Count,
  unverifiedCalls: Count,
  screenCalls: Count,
  librarianCalls: Count,
  retries: Count,
  inputTokens: Count,
  outputTokens: Count,
  billedUsd: Amount,
  estimatedUsd: Amount,
  unpricedCalls: Count,
  durationMs: Amount,
});

const Candidate = z.strictObject({
  type: DreamProposalTypeSchema,
  memoryIds: z.array(Label).min(1).max(2),
});

const Case = z.strictObject({
  historyId: Label,
  title: Label,
  split: z.enum(["development", "held-out"]),
  arm: Arm,
  evidence: z.array(z.strictObject({ id: Label, text: Text, context: Text })).max(64),
  expected: z.array(Candidate).max(64),
  groups: z
    .array(
      z.strictObject({
        memoryIds: z.array(Label).min(1).max(2),
        route: z.enum(["baseline", "review", "skip", "mandatory", "unavailable"]),
        reason: Label,
        proposal: DreamProposalSchema.nullable(),
      })
    )
    .max(128),
  probes: z
    .array(
      z.strictObject({
        kind: z.enum(["answer", "correction", "forgetting", "reversal"]),
        question: Label,
        expected: Text,
        actual: Text,
        passed: z.boolean(),
      })
    )
    .max(64),
  metrics: Metrics,
  usage: Usage,
  failures: z.array(Text).max(128),
});

const Summary = z.strictObject({
  arm: Arm,
  metrics: Metrics,
  heldOut: Metrics,
  usage: Usage,
  p95CaseMs: Amount,
  failedCases: Count,
  totalCases: Count,
});

export const MemoryEvalRunSchema = z
  .strictObject({
    id: z.uuid(),
    schemaVersion: z.literal(1),
    mode: Mode,
    status: z.enum(["completed", "partial", "cancelled"]),
    startedAt: z.iso.datetime(),
    finishedAt: z.iso.datetime(),
    durationMs: Amount,
    metadata: z.strictObject({
      dataset: z.literal("fictional"),
      fixtureVersion: Label,
      fixtureHash: Label,
      policyVersion: Label,
      screeningModel: Label,
      librarianModel: Label,
      answerMethod: Label,
      simulated: z.boolean(),
      notes: z.array(Text).max(16),
    }),
    targets: z.array(z.strictObject({ name: Label, target: Label })).max(16),
    summaries: z.array(Summary).length(4),
    cases: z.array(Case).min(4).max(200),
  })
  .refine((run) => {
    const offline = run.mode === "offline";

    if (
      run.metadata.simulated !== offline ||
      (run.metadata.librarianModel === LOCAL_LIBRARIAN) !== offline ||
      (run.metadata.screeningModel === LOCAL_SCREEN) !== offline
    )
      return false;
    if (new Set(run.summaries.map((summary) => summary.arm)).size !== 4) return false;

    const histories = new Map<string, string>();

    for (const entry of run.cases) {
      if (histories.has(entry.historyId) && histories.get(entry.historyId) !== entry.split)
        return false;
      histories.set(entry.historyId, entry.split);
      const {
        screenCalls,
        librarianCalls,
        verifiedCalls,
        unverifiedCalls,
        unpricedCalls,
        billedUsd,
      } = entry.usage;
      const requests = screenCalls + librarianCalls;
      const confirmations = verifiedCalls + unverifiedCalls;

      if (
        offline
          ? confirmations > 0 || billedUsd > 0
          : confirmations > requests || confirmations + unpricedCalls < requests
      )
        return false;
      const cited = new Set(entry.evidence.map((row) => row.id));

      if (cited.size !== entry.evidence.length) return false;
      for (const { memoryIds, proposal, route } of entry.groups) {
        if (new Set(memoryIds).size !== memoryIds.length || memoryIds.some((id) => !cited.has(id)))
          return false;
        if (!proposal) continue;
        if (route !== "mandatory" && route !== "review") return false;
        if (
          proposal.memoryIds.length !== memoryIds.length ||
          !memoryIds.every((id, i) => proposal.memoryIds[i] === id)
        )
          return false;
      }
    }

    return run.summaries.every(({ arm, totalCases }) => {
      const entries = run.cases.filter((entry) => entry.arm === arm);

      return (
        totalCases === histories.size &&
        entries.length === totalCases &&
        new Set(entries.map((entry) => entry.historyId)).size === totalCases
      );
    });
  }, "The four arms must cover the same histories in one evaluation mode");

export type MemoryEvalRun = z.infer<typeof MemoryEvalRunSchema>;
export type MemoryEvalMode = z.infer<typeof Mode>;
export type MemoryEvalArm = z.infer<typeof Arm>;
export type MemoryEvalSummary = z.infer<typeof Summary>;
export type MemoryEvalCase = z.infer<typeof Case>;
export type MemoryEvalMetrics = z.infer<typeof Metrics>;
export type MemoryEvalUsage = z.infer<typeof Usage>;
