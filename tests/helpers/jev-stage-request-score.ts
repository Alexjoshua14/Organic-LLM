import type { JevStageActionKind } from "@/lib/jev-stage/schema";
import type { JevStageRequestCase } from "@/tests/fixtures/jev-stage-requests";

/** Pure scoring for the Jev Stage router eval. No model calls and no runtime imports. */

/** One request the router acted on, in message order. `text` is cut from the message. */
export type JevStageDecision = {
  text: string;
  action: JevStageActionKind;
  captureText?: string;
  correctionTarget?: string;
};

export type JevStageRequestScore = {
  labeled: number;
  covered: number;
  /** Indexes of the labels no decision covered. */
  uncovered: number[];
  /** Same requests with the same edges, ignoring whitespace, punctuation and list numbers. */
  exactSplit: boolean;
  /** Neighboring labels that share one decision. */
  missedSplits: number;
  /** Decisions beyond the first inside one label, or outside every label. */
  extraSplits: number;
  captures: { expected: number; exact: number };
  /** Null when no worker was active, so there was nothing to decide. */
  correctionCorrect: boolean | null;
  /** Uncovered labels a respond or orchestrate decision may still finish. Never in `covered`. */
  unobserved: number;
};

type Span = { start: number; end: number };

const LEADING_EDGE = /^(?:\s*\d{1,2}[.)](?=\s))?[\s\p{P}]*/u;
const TRAILING_EDGE = /[\s\p{P}]+$/u;

/** Finds each text in order, so a repeated phrase maps to its own occurrence. */
function locate(message: string, texts: readonly string[]): (Span | null)[] {
  let cursor = 0;

  return texts.map((text) => {
    const lead = LEADING_EDGE.exec(text)?.[0].length ?? 0;
    const core = text.slice(lead).replace(TRAILING_EDGE, "");

    if (!core) return null;
    const ahead = message.indexOf(core, cursor);
    const start = ahead >= 0 ? ahead : message.indexOf(core);

    if (start < 0) return null;
    cursor = start + core.length;

    return { start, end: cursor };
  });
}

function overlap(a: Span, b: Span): number {
  return Math.max(0, Math.min(a.end, b.end) - Math.max(a.start, b.start));
}

function coversHalf(decision: Span | null, label: Span | null): boolean {
  return !!decision && !!label && overlap(decision, label) * 2 >= label.end - label.start;
}

/**
 * Pairs labels with decisions, one each, covering as many labels as possible. Taking the first
 * free decision instead could strand a later label that had only that option.
 */
function matchLabels(options: readonly number[][]): Map<number, number> {
  const labelOf = new Map<number, number>();
  const assign = (label: number, tried: Set<number>): boolean => {
    for (const decision of options[label] ?? []) {
      if (tried.has(decision)) continue;
      tried.add(decision);
      const holder = labelOf.get(decision);

      if (holder === undefined || assign(holder, tried)) {
        labelOf.set(decision, label);

        return true;
      }
    }

    return false;
  };

  options.forEach((_, label) => assign(label, new Set()));

  return new Map([...labelOf].map(([decision, label]) => [label, decision]));
}

function isCorrectionRight(
  testCase: JevStageRequestCase,
  decisions: readonly JevStageDecision[]
): boolean | null {
  if (!testCase.activeWorkers?.length) return null;
  const targets = decisions.flatMap((decision) => decision.correctionTarget ?? []);

  // A second correction would send a separate request to the worker too.
  return testCase.correctionTarget
    ? targets.length === 1 && targets[0] === testCase.correctionTarget
    : targets.length === 0;
}

export function scoreJevStageRequests(
  testCase: JevStageRequestCase,
  decisions: readonly JevStageDecision[]
): JevStageRequestScore {
  const { message, requests } = testCase;
  const labels = locate(message, requests.map((request) => request.text));
  const spans = locate(message, decisions.map((decision) => decision.text));

  const matched = matchLabels(
    requests.map((request, index) =>
      decisions.flatMap((decision, at) =>
        decision.action === request.action && coversHalf(spans[at]!, labels[index]!) ? [at] : []
      )
    )
  );
  const uncovered = requests.flatMap((_, index) => (matched.has(index) ? [] : [index]));

  // Each decision belongs to the label it overlaps most; any left over is an extra split.
  const used = new Set<number>();
  for (const span of spans) {
    if (!span) continue;
    const overlaps = labels.map((label) => (label ? overlap(span, label) : 0));
    const most = Math.max(0, ...overlaps);

    if (most > 0) used.add(overlaps.indexOf(most));
  }

  const expected = requests.flatMap((request, index) =>
    request.captureText === undefined ? [] : [{ index, text: request.captureText }]
  );
  const exact = expected.filter(({ index, text }) => {
    const decision = decisions[matched.get(index) ?? -1];

    return decision?.captureText?.trim() === text;
  });
  // A correction goes to its worker and the turn stops, so its action can't finish anything.
  const mayFinishRest = decisions.some(
    (decision) =>
      !decision.correctionTarget &&
      (decision.action === "respond" || decision.action === "orchestrate")
  );

  return {
    labeled: requests.length,
    covered: matched.size,
    uncovered,
    exactSplit:
      spans.length === labels.length &&
      spans.every(
        (span, index) =>
          !!span && span.start === labels[index]?.start && span.end === labels[index]?.end
      ),
    missedSplits: labels
      .slice(1)
      .filter((label, index) =>
        spans.some((span) => coversHalf(span, labels[index]!) && coversHalf(span, label))
      ).length,
    extraSplits: decisions.length - used.size,
    captures: { expected: expected.length, exact: exact.length },
    correctionCorrect: isCorrectionRight(testCase, decisions),
    unobserved: mayFinishRest ? uncovered.length : 0,
  };
}

/** Nearest-rank percentile, `p` from 0 to 100. Null for an empty sample. */
export function percentile(values: readonly number[], p: number): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((Math.min(100, Math.max(0, p)) / 100) * sorted.length);

  return sorted[Math.max(0, rank - 1)]!;
}

export function summarizeLatency(values: readonly number[]) {
  return { p50: percentile(values, 50), p95: percentile(values, 95), samples: values.length };
}

export type JevStageScoredRun = {
  score: JevStageRequestScore;
  fellBack: boolean;
  latencyMs: number;
  /** Null when a call was made but its cost is unknown. Never pass 0 for that. */
  costUsd: number | null;
};

const rate = (part: number, whole: number) => (whole ? part / whole : null);

/** Rates are 0 to 1, and null when nothing was measured. */
export function summarizeJevStageScores(runs: readonly JevStageScoredRun[]) {
  const sum = (read: (score: JevStageRequestScore) => number) =>
    runs.reduce((total, run) => total + read(run.score), 0);
  const labeled = sum((score) => score.labeled);
  const covered = sum((score) => score.covered);
  const captures = {
    expected: sum((score) => score.captures.expected),
    exact: sum((score) => score.captures.exact),
  };
  const corrections = runs.flatMap((run) => run.score.correctionCorrect ?? []);
  const costs = runs.flatMap((run) => run.costUsd ?? []);
  const totalUsd = costs.length ? costs.reduce((total, cost) => total + cost, 0) : null;

  return {
    runs: runs.length,
    labeled,
    covered,
    routingAccuracy: rate(covered, labeled),
    exactSplitRate: rate(runs.filter((run) => run.score.exactSplit).length, runs.length),
    /** Runs with at least one missed or extra split, then the splits themselves. */
    underSplit: runs.filter((run) => run.score.missedSplits > 0).length,
    overSplit: runs.filter((run) => run.score.extraSplits > 0).length,
    missedSplits: sum((score) => score.missedSplits),
    extraSplits: sum((score) => score.extraSplits),
    fallbackRate: rate(runs.filter((run) => run.fellBack).length, runs.length),
    captures: { ...captures, accuracy: rate(captures.exact, captures.expected) },
    corrections: {
      scored: corrections.length,
      correct: corrections.filter(Boolean).length,
      accuracy: rate(corrections.filter(Boolean).length, corrections.length),
    },
    unobserved: sum((score) => score.unobserved),
    latencyMs: summarizeLatency(runs.map((run) => run.latencyMs)),
    cost: {
      totalUsd,
      meanUsd: totalUsd === null ? null : totalUsd / costs.length,
      samples: costs.length,
      missing: runs.length - costs.length,
    },
  };
}

export type JevStageScoreSummary = ReturnType<typeof summarizeJevStageScores>;
