import { describe, expect, test } from "bun:test";

import { runMemoryEvaluation } from "@/lib/evals/memory/run";
import { evaluateFictionalSuite } from "@/lib/evals/memory/suite";
import { offlineReviewers, readAssessment } from "@/lib/evals/memory/reviewers";
import { MemoryEvalRunSchema, MEMORY_EVAL_ARMS } from "@/lib/evals/memory/types";
import { discoverChangedGroups } from "@/lib/memory/dream/discovery";
import { proposalFor } from "@/lib/memory/dream/review";
import { FIXTURE_OWNER, fictionalHistories } from "@/test-data/memory-dream";

describe("Fictional memory evaluation", () => {
  test("same unseen histories and policy baseline for all four arms, unpriced dry simulation", async () => {
    const run = await runMemoryEvaluation();
    const heldOut = fictionalHistories()
      .filter((item) => item.split === "held-out")
      .map(({ id }) => id);

    expect(run.status).toBe("completed");
    expect(
      run.cases
        .filter((c) => c.historyId === "stay-off")
        .every((c) => !c.groups.length && !c.evidence.length)
    ).toBe(true);
    expect(run.cases.some((c) => c.failures.some((e) => e.includes("not discovered")))).toBe(true);
    expect(
      run.cases.some((c) => c.arm === "jev" && c.failures.some((e) => e.includes("screened out")))
    ).toBe(true);
    expect(run.mode).toBe("offline");
    expect(run.metadata.dataset).toBe("fictional");
    expect(run.metadata.simulated).toBe(true);
    expect(heldOut.length).toBeGreaterThan(0);
    expect(run.summaries.map((s) => s.arm)).toEqual([...MEMORY_EVAL_ARMS]);
    for (const summary of run.summaries) {
      const cases = run.cases.filter((c) => c.arm === summary.arm);

      expect(cases.filter((c) => c.split === "held-out").map((c) => c.historyId)).toEqual(heldOut);
      expect(summary.totalCases).toBe(cases.length);
      expect(summary.usage.billedUsd).toBe(0);
      expect(summary.p95CaseMs).toBeGreaterThanOrEqual(0);
      expect(summary.heldOut.answerQuality.denominator).toBeGreaterThan(0);
      expect(summary.heldOut.answerQuality.denominator).toBeLessThan(
        summary.metrics.answerQuality.denominator
      );
      for (const metric of [
        summary.metrics.correctionConsistency,
        summary.metrics.forgettingConsistency,
        summary.metrics.reversalConsistency,
      ]) {
        expect(metric.denominator).toBeGreaterThan(0);
        expect(metric.numerator).toBe(metric.denominator);
      }
    }
    const corrections = run.cases.filter((entry) => entry.historyId === "correction-retry");

    expect(corrections).toHaveLength(MEMORY_EVAL_ARMS.length);
    for (const entry of corrections) {
      expect(entry.evidence.some((row) => row.text.includes("English"))).toBe(true);
      expect(entry.probes.find((probe) => probe.kind === "answer")).toMatchObject({
        actual: "Use French headings.",
        passed: true,
      });
    }
    const [baseline, unscreened, rules, jev] = run.summaries;

    expect(baseline!.usage.librarianCalls).toBe(0);
    expect(baseline!.metrics.candidateRecall.denominator).toBe(0);
    expect(unscreened!.usage.librarianCalls).toBeGreaterThan(rules!.usage.librarianCalls);
    expect(jev!.usage.screenCalls).toBeGreaterThan(0);
    expect(jev!.usage.estimatedUsd).toBeGreaterThan(0);
    expect(unscreened!.metrics.candidateRecall.denominator).toBe(
      rules!.metrics.candidateRecall.denominator
    );
    expect(rules!.metrics.screeningRecall.numerator).toBeLessThan(
      rules!.metrics.screeningRecall.denominator
    );
    expect(run.cases.some((c) => c.failures.some((msg) => msg.includes("screened out")))).toBe(
      true
    );
    expect(run.cases.every((c) => !c.evidence.some((e) => e.text.includes("slides")))).toBe(true);
    expect(
      run.cases
        .filter((c) => c.historyId === "erase-in-flight")
        .every((c) => !c.evidence.some((e) => e.id === "a" || e.id === "b"))
    ).toBe(true);
  });

  test("original source packets reach the same librarian on each arm, a threshold is not a result", async () => {
    const calls: string[] = [];
    const run = await evaluateFictionalSuite(
      { id: crypto.randomUUID(), mode: "offline" },
      {
        screen: async () => ({ review: true, reason: "forward" }),
        review: async (group) => {
          calls.push(group.rows.map((r) => r.text).join(" "));
          return null;
        },
      }
    );

    expect(calls.filter((text) => text.includes("only for the launch")).length).toBe(3);
    expect(
      calls.filter((text) =>
        text.includes(
          "Atlas weekly reports open with a paragraph. Atlas weekly reports open with a paragraph."
        )
      ).length
    ).toBe(3);
    expect(run.summaries[1]!.metrics.candidateRecall.numerator).toBe(0);
    expect(run.targets.length).toBeGreaterThan(0);
    expect(run.summaries[1]!.metrics.answerQuality).toEqual(
      run.summaries[0]!.metrics.answerQuality
    );
  });

  test("adversarial reviewers cause measured false merges, loss of useful details and answer regressions", async () => {
    const faulty = await evaluateFictionalSuite(
      { id: crypto.randomUUID(), mode: "offline" },
      {
        ...offlineReviewers,
        review: async (group) =>
          proposalFor(
            group,
            group.basis === "expiry"
              ? "stale"
              : group.basis === "reference"
                ? "consolidation"
                : "conflict",
            "Bad simulated proposal"
          ),
      }
    );
    const metrics = faulty.summaries[1]!.metrics;

    expect(metrics.falseMerges.numerator).toBeGreaterThan(0);
    expect(metrics.informationLoss.numerator).toBeGreaterThan(0);
    expect(metrics.regressions.numerator).toBeGreaterThan(0);
  });

  test("held-out histories and model presentation cannot be silently mixed", async () => {
    const run = await runMemoryEvaluation();

    expect(MemoryEvalRunSchema.safeParse(JSON.parse(JSON.stringify(run))).success).toBe(true);
    expect(MemoryEvalRunSchema.safeParse({ ...run, mode: "gateway" }).success).toBe(false);
    expect(
      MemoryEvalRunSchema.safeParse({ ...run, summaries: Array(4).fill(run.summaries[0]) }).success
    ).toBe(false);
    expect(MemoryEvalRunSchema.safeParse({ ...run, cases: run.cases.slice(1) }).success).toBe(
      false
    );
    expect(
      MemoryEvalRunSchema.safeParse({ ...run, metadata: { ...run.metadata, dataset: "personal" } })
        .success
    ).toBe(false);
    expect(
      MemoryEvalRunSchema.safeParse({
        ...run,
        mode: "gateway",
        metadata: { ...run.metadata, simulated: false },
      }).success
    ).toBe(false);
    const wrongSplit = structuredClone(run);
    wrongSplit.cases[0]!.split = "held-out";
    expect(MemoryEvalRunSchema.safeParse(wrongSplit).success).toBe(false);
    const fabricated = structuredClone(run);
    fabricated.cases.find((c) => c.groups[0]?.proposal)!.groups[0]!.proposal!.evidence[0]!.id =
      "invented";
    expect(MemoryEvalRunSchema.safeParse(fabricated).success).toBe(false);
    await expect(runMemoryEvaluation({ mode: "gateway" })).rejects.toThrow("administrator");
    const arbitrary = { mode: "gateway" as const, memories: [] };
    await expect(runMemoryEvaluation(arbitrary)).rejects.toThrow("fictional");
  });

  test("invalid citations, action injection, suppression and invented fields are rejected", () => {
    const fixture = fictionalHistories()[0]!;
    const group = discoverChangedGroups({
      enabled: true,
      ownerId: FIXTURE_OWNER,
      memories: fixture.rows,
      changedIds: fixture.changedIds,
    }).groups[0]!;

    for (const result of [
      { type: "duplicate", memoryIds: ["a", "z"] },
      { type: "duplicate", memoryIds: ["a", "a"] },
      { type: "delete", memoryIds: ["a", "b"] },
      { type: "stale", memoryIds: ["a", "b"] },
      { type: "duplicate", memoryIds: ["a", "b"], subject: "Invented" },
    ])
      expect(() => readAssessment(group, result)).toThrow();
    expect(readAssessment(group, { type: "duplicate", memoryIds: ["b", "a"] })?.memoryIds).toEqual([
      "a",
      "b",
    ]);
  });

  test("aborted and failed passes preserve the difference between missing and rejected evidence", async () => {
    const aborted = await runMemoryEvaluation({ signal: AbortSignal.abort() });

    expect(aborted.status).toBe("cancelled");
    expect(aborted.summaries.every((s) => !s.usage.librarianCalls && !s.usage.screenCalls)).toBe(
      true
    );
    const partial = await evaluateFictionalSuite(
      { id: crypto.randomUUID(), mode: "offline" },
      {
        ...offlineReviewers,
        screen: async () => {
          throw new Error("SECRET_CANARY");
        },
      }
    );

    expect(partial.status).toBe("partial");
    const unavailable = partial.cases.find((c) => c.groups.some((g) => g.route === "unavailable"))!;
    expect(unavailable.metrics.answerQuality.denominator).toBe(0);
    expect(unavailable.probes.find((p) => p.kind === "answer")?.actual).toContain("Unmeasured");
    expect(JSON.stringify(partial)).not.toContain("SECRET_CANARY");
    expect(partial.cases.some((e) => e.groups.some((g) => g.route === "unavailable"))).toBe(true);
  });
});
