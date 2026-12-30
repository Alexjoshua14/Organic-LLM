import type { DreamMemory, DreamProposal } from "@/lib/memory/dream/types";
import type { AnswerProbe, FictionalHistory } from "@/test-data/memory-dream";
import type {
  MemoryEvalArm,
  MemoryEvalCase,
  MemoryEvalMetrics,
  MemoryEvalSummary,
  MemoryEvalUsage,
} from "./types";

import { readAnswer } from "./replay";

function count() {
  return { numerator: 0, denominator: 0 };
}

function metrics(): MemoryEvalMetrics {
  return {
    discoveryRecall: count(),
    screeningRecall: count(),
    candidateRecall: count(),
    falseMerges: count(),
    informationLoss: count(),
    correctionConsistency: count(),
    forgettingConsistency: count(),
    reversalConsistency: count(),
    answerQuality: count(),
    regressions: count(),
  };
}

export function emptyUsage(): MemoryEvalUsage {
  return {
    verifiedCalls: 0,
    unverifiedCalls: 0,
    screenCalls: 0,
    librarianCalls: 0,
    retries: 0,
    inputTokens: 0,
    outputTokens: 0,
    billedUsd: 0,
    estimatedUsd: 0,
    unpricedCalls: 0,
    durationMs: 0,
  };
}

function observe(metric: ReturnType<typeof count>, event: boolean) {
  metric.numerator += Number(event);
  metric.denominator++;
}

function keys(ids: string[]) {
  return JSON.stringify([...ids].sort());
}

function evaluateRead(probe: AnswerProbe, answer: string) {
  const text = answer.toLowerCase();
  const missed = probe.required.filter((term) => !text.includes(term.toLowerCase()));
  const forbidden = (probe.forbidden ?? []).some((term) => text.includes(term.toLowerCase()));

  return { passed: !missed.length && !forbidden, missed };
}

/** Gold labels live here, downstream of retrieval, routing and review. */
export function scoreCase(args: {
  arm: MemoryEvalArm;
  history: FictionalHistory;
  rows: DreamMemory[];
  groups: MemoryEvalCase["groups"];
  lifecycle: MemoryEvalCase["probes"];
  usage: MemoryEvalUsage;
}): MemoryEvalCase {
  const { arm, history, rows, groups, lifecycle, usage } = args;
  const results = metrics();
  const failures: string[] = [];
  const proposals = groups.map((g) => g.proposal).filter((p) => p !== null);
  const probes = [...lifecycle];

  if (arm !== "baseline") {
    for (const expected of history.expected) {
      const group = groups.find((row) => keys(row.memoryIds) === keys(expected.memoryIds));
      const matched = group?.proposal?.type === expected.type;

      observe(results.discoveryRecall, !!group);
      if (group)
        observe(results.screeningRecall, group.route === "mandatory" || group.route === "review");
      observe(results.candidateRecall, matched);
      if (!matched) {
        const why = !group
          ? "not discovered"
          : group.route === "skip"
            ? "screened out"
            : group.route === "unavailable"
              ? "unavailable"
              : "librarian missed";

        failures.push(why + " · " + expected.type + " · " + expected.memoryIds.join(" + "));
      }
    }
    for (const group of groups) {
      if (group.route === "unavailable")
        failures.push(group.reason + " · " + group.memoryIds.join(" + "));
    }
    for (const p of proposals) {
      const correct = history.expected.some(
        (e) => e.type === p.type && keys(e.memoryIds) === keys(p.memoryIds)
      );

      if (p.type === "duplicate" || p.type === "consolidation")
        observe(results.falseMerges, !correct);
      if (!correct) failures.push("Unsupported " + p.type + " · " + p.memoryIds.join(" + "));
    }
  }
  for (const probe of lifecycle) {
    const metric =
      probe.kind === "correction"
        ? results.correctionConsistency
        : probe.kind === "reversal"
          ? results.reversalConsistency
          : results.forgettingConsistency;

    observe(metric, probe.passed);
    if (!probe.passed) failures.push(probe.question);
  }
  // A provider outage is a missed review, never a successful baseline answer.
  const complete = !groups.some((g) => g.route === "unavailable");

  for (const probe of history.probes) {
    if (!complete) {
      probes.push({
        kind: "answer",
        question: probe.question,
        passed: false,
        expected: probe.required.join(" + "),
        actual: "Unmeasured because review was unavailable",
      });
      continue;
    }
    const answer = (candidates: DreamProposal[]) =>
      readAnswer(
        rows,
        { question: probe.question, scope: probe.scope, asOf: probe.asOf },
        candidates
      );
    const baseline = answer([]);
    const actual = arm === "baseline" ? baseline : answer(proposals);
    const { passed, missed } = evaluateRead(probe, actual);
    const before = evaluateRead(probe, baseline);

    observe(results.answerQuality, passed);
    if (before.passed) observe(results.regressions, !passed);
    for (const term of probe.required) {
      if (!before.missed.includes(term)) observe(results.informationLoss, missed.includes(term));
    }
    probes.push({
      kind: "answer",
      question: probe.question,
      actual,
      passed,
      expected:
        probe.required.join(" + ") +
        (probe.forbidden ? " · exclude " + probe.forbidden.join(", ") : ""),
    });
    if (!passed) failures.push("Answer failed · " + probe.question);
  }

  return {
    arm,
    historyId: history.id,
    title: history.title,
    split: history.split,
    expected: history.expected,
    evidence: rows.map(
      ({
        id,
        text,
        subject,
        kind,
        scope,
        source,
        revision,
        recordedAt,
        validFrom,
        validUntil,
        relatedIds,
        attribute,
      }) => ({
        id,
        text,
        context: JSON.stringify({
          subject,
          kind,
          scope,
          source,
          revision,
          recordedAt,
          validFrom,
          validUntil,
          relatedIds,
          attribute,
        }),
      })
    ),
    groups,
    probes,
    usage,
    metrics: results,
    failures,
  };
}

export function summarizeArm(arm: MemoryEvalArm, cases: MemoryEvalCase[]): MemoryEvalSummary {
  const subset = cases.filter((item) => item.arm === arm);
  const total = metrics();
  const heldOut = metrics();
  const usage = emptyUsage();

  for (const entry of subset) {
    for (const name of Object.keys(usage) as (keyof MemoryEvalUsage)[])
      usage[name] += entry.usage[name];
    for (const key of Object.keys(total) as (keyof MemoryEvalMetrics)[]) {
      const part = entry.metrics[key];

      total[key].numerator += part.numerator;
      total[key].denominator += part.denominator;
      if (entry.split === "held-out") {
        heldOut[key].numerator += part.numerator;
        heldOut[key].denominator += part.denominator;
      }
    }
  }
  const sorted = subset.map((entry) => entry.usage.durationMs).sort((a, b) => a - b);

  return {
    arm,
    metrics: total,
    heldOut,
    usage,
    p95CaseMs: sorted[Math.ceil(0.95 * sorted.length) - 1] ?? 0,
    failedCases: subset.filter((entry) => entry.failures.length > 0).length,
    totalCases: subset.length,
  };
}
