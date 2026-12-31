import { describe, expect, test } from "bun:test";

import {
  JEV_STAGE_REQUEST_CASES,
  type JevStageRequestCase,
} from "@/tests/fixtures/jev-stage-requests";
import {
  percentile,
  scoreJevStageRequests,
  summarizeJevStageScores,
  type JevStageDecision,
} from "@/tests/helpers/jev-stage-request-score";

const WORKER = { turnId: "worker-a", goal: "Draft a menu" };

const twoRequests: JevStageRequestCase = {
  id: "two",
  message: "save the idea moss lamp, and show the overview.",
  set: "tune",
  tags: [],
  requests: [
    { text: "save the idea moss lamp", action: "captures", captureText: "moss lamp" },
    { text: "show the overview", action: "view_switch" },
  ],
};
const capture: JevStageDecision = {
  text: "save the idea moss lamp",
  action: "captures",
  captureText: "moss lamp",
};
const overview: JevStageDecision = { text: "show the overview", action: "view_switch" };

function whole(action: JevStageDecision["action"], extra: Partial<JevStageDecision> = {}) {
  return [{ text: twoRequests.message, action, ...extra }];
}

describe("jev-stage request scoring", () => {
  test("a perfect split covers every label", () => {
    expect(scoreJevStageRequests(twoRequests, [capture, overview])).toEqual({
      labeled: 2,
      covered: 2,
      uncovered: [],
      exactSplit: true,
      missedSplits: 0,
      extraSplits: 0,
      captures: { expected: 1, exact: 1 },
      correctionCorrect: null,
      unobserved: 0,
    });
  });

  test("one decision on the whole message covers at most one label", () => {
    const score = scoreJevStageRequests(
      twoRequests,
      whole("captures", { captureText: twoRequests.message })
    );

    expect(score).toMatchObject({
      covered: 1,
      uncovered: [1],
      exactSplit: false,
      missedSplits: 1,
      extraSplits: 0,
      captures: { expected: 1, exact: 0 },
      unobserved: 0,
    });
  });

  test("two labels with the same action still need two decisions", () => {
    const same: JevStageRequestCase = {
      ...twoRequests,
      message: "save kelp soap. save folding kite",
      requests: [
        { text: "save kelp soap", action: "captures" },
        { text: "save folding kite", action: "captures" },
      ],
    };

    expect(
      scoreJevStageRequests(same, [{ text: same.message, action: "captures" }]).covered
    ).toBe(1);
  });

  test("respond and orchestrate leave the rest unobserved, never covered", () => {
    for (const action of ["respond", "orchestrate"] as const) {
      expect(scoreJevStageRequests(twoRequests, whole(action))).toMatchObject({
        covered: 0,
        unobserved: 2,
      });
    }
  });

  test("a correction ends the turn, so its action leaves nothing unobserved", () => {
    const score = scoreJevStageRequests(
      twoRequests,
      whole("respond", { correctionTarget: WORKER.turnId })
    );

    expect(score.unobserved).toBe(0);
  });

  test("the right text with the wrong action is not covered", () => {
    const score = scoreJevStageRequests(twoRequests, [
      { ...capture, action: "recall" },
      overview,
    ]);

    expect(score).toMatchObject({ covered: 1, uncovered: [0], exactSplit: true, unobserved: 0 });
  });

  test("a decision must overlap at least half of the label", () => {
    const half: JevStageRequestCase = {
      ...twoRequests,
      message: "abcdefgh",
      requests: [{ text: "abcdefgh", action: "respond" }],
    };
    const covered = (text: string) =>
      scoreJevStageRequests(half, [{ text, action: "respond" }]).covered;

    expect(covered("abcd")).toBe(1);
    expect(covered("abc")).toBe(0);
    expect(covered("invented")).toBe(0);
  });

  test("a shared decision goes to the label that has no other option", () => {
    const shared: JevStageRequestCase = {
      ...twoRequests,
      message: "aaaa bbbb",
      requests: [
        { text: "aaaa", action: "respond" },
        { text: "bbbb", action: "respond" },
      ],
    };
    // The first decision fits both labels; the second fits only the first label.
    const score = scoreJevStageRequests(shared, [
      { text: "aaaa bbbb", action: "respond" },
      { text: "aaaa", action: "respond" },
    ]);

    expect(score.covered).toBe(2);
  });

  test("boundaries ignore surrounding whitespace, punctuation and list numbers", () => {
    const list: JevStageRequestCase = {
      ...twoRequests,
      message: '1. "save the idea moss lamp";\n2. show the overview.\n',
    };

    expect(
      scoreJevStageRequests(list, [
        { ...capture, text: '1. "save the idea moss lamp";\n' },
        { ...overview, text: "2. show the overview.\n" },
      ]).exactSplit
    ).toBe(true);
    expect(
      scoreJevStageRequests(twoRequests, [
        capture,
        { ...overview, text: "and show the overview." },
      ])
    ).toMatchObject({ exactSplit: false, missedSplits: 0, extraSplits: 0, covered: 2 });
  });

  test("counts a split inside one request, and one outside every request", () => {
    expect(
      scoreJevStageRequests(twoRequests, [
        { text: "save the idea", action: "captures" },
        { text: "moss lamp", action: "respond" },
        overview,
      ])
    ).toMatchObject({ exactSplit: false, missedSplits: 0, extraSplits: 1 });
    expect(
      scoreJevStageRequests(twoRequests, [capture, { text: "and", action: "respond" }, overview])
        .extraSplits
    ).toBe(1);
  });

  test("a repeated phrase maps to its own occurrence", () => {
    const repeated: JevStageRequestCase = {
      ...twoRequests,
      message: "show the overview, clear the board, show the overview",
      requests: [
        { text: "show the overview", action: "view_switch" },
        { text: "clear the board", action: "clear_pieces" },
        { text: "show the overview", action: "view_switch" },
      ],
    };
    const decisions = repeated.requests.map(({ text, action }) => ({ text, action }));

    expect(scoreJevStageRequests(repeated, decisions)).toMatchObject({
      covered: 3,
      exactSplit: true,
    });
  });

  test("corrections need exactly one decision on the right worker", () => {
    const corrected = {
      ...twoRequests,
      activeWorkers: [WORKER],
      correctionTarget: WORKER.turnId,
    };
    const correct = (testCase: JevStageRequestCase, targets: (string | undefined)[]) =>
      scoreJevStageRequests(
        testCase,
        [capture, overview].map((decision, index) => ({
          ...decision,
          correctionTarget: targets[index],
        }))
      ).correctionCorrect;

    expect(correct(corrected, [WORKER.turnId, undefined])).toBe(true);
    expect(correct(corrected, [WORKER.turnId, WORKER.turnId])).toBe(false);
    expect(correct(corrected, ["worker-b", undefined])).toBe(false);
    expect(correct(corrected, [undefined, undefined])).toBe(false);

    const independent = { ...twoRequests, activeWorkers: [WORKER] };

    expect(correct(independent, [undefined, undefined])).toBe(true);
    expect(correct(independent, [WORKER.turnId, undefined])).toBe(false);
  });

  test("no decisions scores zero without failing", () => {
    expect(scoreJevStageRequests(twoRequests, [])).toMatchObject({
      covered: 0,
      exactSplit: false,
      missedSplits: 0,
      extraSplits: 0,
      unobserved: 0,
    });
  });
});

describe("jev-stage request summary", () => {
  test("aggregates over requests and runs", () => {
    const summary = summarizeJevStageScores([
      {
        score: scoreJevStageRequests(twoRequests, [capture, overview]),
        fellBack: false,
        latencyMs: 100,
        costUsd: 0.002,
      },
      {
        score: scoreJevStageRequests(twoRequests, whole("respond")),
        fellBack: true,
        latencyMs: 300,
        costUsd: 0.004,
      },
    ]);

    expect(summary).toMatchObject({
      runs: 2,
      labeled: 4,
      covered: 2,
      routingAccuracy: 0.5,
      exactSplitRate: 0.5,
      underSplit: 1,
      overSplit: 0,
      fallbackRate: 0.5,
      captures: { expected: 2, exact: 1, accuracy: 0.5 },
      unobserved: 2,
      latencyMs: { p50: 100, p95: 300, samples: 2 },
    });
    expect(summary.cost.totalUsd).toBeCloseTo(0.006, 10);
    expect(summary.cost.meanUsd).toBeCloseTo(0.003, 10);
  });

  test("a missing cost is counted, not averaged in as zero", () => {
    const score = scoreJevStageRequests(twoRequests, [capture, overview]);
    const run = { score, fellBack: false, latencyMs: 100 };

    expect(
      summarizeJevStageScores([
        { ...run, costUsd: 0.002 },
        { ...run, costUsd: null },
      ]).cost
    ).toEqual({ totalUsd: 0.002, meanUsd: 0.002, samples: 1, missing: 1 });
    expect(summarizeJevStageScores([{ ...run, costUsd: null }]).cost).toEqual({
      totalUsd: null,
      meanUsd: null,
      samples: 0,
      missing: 1,
    });
  });

  test("empty input has null rates and no NaN", () => {
    const summary = summarizeJevStageScores([]);

    expect(summary).toMatchObject({
      routingAccuracy: null,
      exactSplitRate: null,
      fallbackRate: null,
      captures: { accuracy: null },
      corrections: { accuracy: null },
      latencyMs: { p50: null, p95: null, samples: 0 },
      cost: { totalUsd: null, meanUsd: null },
    });
    // JSON turns NaN into null, so look for it before serializing.
    expect(Bun.inspect(summary, { depth: 5 })).not.toContain("NaN");
  });

  test("percentile uses the nearest rank and leaves its input alone", () => {
    const values = [40, 10, 30, 20];

    expect(percentile(values, 50)).toBe(20);
    expect(percentile(values, 95)).toBe(40);
    expect(percentile(values, 0)).toBe(10);
    expect(percentile(values, 100)).toBe(40);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 50)).toBeNull();
    expect(values).toEqual([40, 10, 30, 20]);
  });
});

describe("jev-stage request fixture", () => {
  test("ids are unique and both sets have cases", () => {
    const ids = JEV_STAGE_REQUEST_CASES.map((entry) => entry.id);

    expect(new Set(ids).size).toBe(ids.length);
    for (const set of ["tune", "holdout"]) {
      expect(JEV_STAGE_REQUEST_CASES.some((entry) => entry.set === set)).toBe(true);
    }
  });

  test("every action kind is labeled at least once", () => {
    const labeled = new Set(
      JEV_STAGE_REQUEST_CASES.flatMap((entry) => entry.requests.map((request) => request.action))
    );

    expect([...labeled].sort()).toEqual([
      "captures",
      "clear_pieces",
      "designer_brief",
      "memory_search",
      "orchestrate",
      "recall",
      "respond",
      "specialists",
      "view_switch",
      "web_search",
    ]);
  });

  test.each(JEV_STAGE_REQUEST_CASES.map((entry) => [entry.id, entry] as const))(
    "%s has valid labels",
    (_id, entry) => {
      let cursor = 0;

      expect(entry.message.length).toBeLessThanOrEqual(8000);
      expect(entry.requests.length).toBeGreaterThan(0);
      for (const request of entry.requests) {
        const at = entry.message.indexOf(request.text, cursor);

        expect(request.text.trim()).not.toBe("");
        expect(at).toBeGreaterThanOrEqual(cursor);
        cursor = at + request.text.length;
        if (request.captureText !== undefined) {
          expect(request.action).toBe("captures");
          expect(request.text).toContain(request.captureText);
        }
      }

      if (entry.tags.includes("multi")) {
        expect(entry.requests.length).toBeGreaterThanOrEqual(2);
      } else {
        // A turn runs one request as the whole message, so the label must be the whole message.
        expect(entry.requests.map((request) => request.text)).toEqual([entry.message]);
      }
      if (entry.correctionTarget) {
        expect(entry.activeWorkers?.map((worker) => worker.turnId)).toContain(
          entry.correctionTarget
        );
      }
    }
  );

  test("only joining words sit between requests, so a perfect split can be accepted", () => {
    const leftovers = JEV_STAGE_REQUEST_CASES.flatMap((entry) => {
      let rest = entry.message;

      for (const { text } of entry.requests) rest = rest.replace(text, " ");
      const words = rest
        .replace(/^\s*\d{1,2}[.)]\s/gm, " ")
        .replace(/\b(?:and|then|also|plus)\b/gi, " ")
        .match(/[\p{L}\p{N}]+/gu);

      return words ? [{ id: entry.id, words }] : [];
    });

    expect(leftovers).toEqual([]);
  });

  test.each(JEV_STAGE_REQUEST_CASES.map((entry) => [entry.id, entry] as const))(
    "%s gets a perfect score from its own labels",
    (_id, entry) => {
      const decisions: JevStageDecision[] = entry.requests.map((request, index) => ({
        ...request,
        // In every correction case the first request is the correction.
        correctionTarget: index === 0 ? entry.correctionTarget : undefined,
      }));
      const score = scoreJevStageRequests(entry, decisions);

      expect(score.covered).toBe(score.labeled);
      expect(score.exactSplit).toBe(true);
      expect(score.missedSplits + score.extraSplits).toBe(0);
      expect(score.captures.exact).toBe(score.captures.expected);
      expect(score.correctionCorrect).not.toBe(false);
    }
  );
});
