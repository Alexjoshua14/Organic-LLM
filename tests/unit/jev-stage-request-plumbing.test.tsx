import { afterEach, describe, expect, test } from "bun:test";
import { cleanup, render, within } from "@testing-library/react";
import { Dialog } from "radix-ui";

import { JevStageInsightPanel } from "@/components/jev-stage/insight-panel";
import { createJevApprovalPolicy } from "@/lib/jev-stage/approval-policy";
import { runJevStageDesign } from "@/lib/jev-stage/design";
import {
  emptyJevStageBundle,
  JevStageRequestRouteSchema,
  JevStageStreamEventSchema,
  JevStageTraceEventSchema,
  JevStageTurnInsightSchema,
  type JevStageRequestResult,
  type JevStageTurnInsight,
} from "@/lib/jev-stage/schema";
import type { JevStageSplit } from "@/lib/jev-stage/split";
import { withCallSummary } from "@/lib/jev-stage/trace";
import { JEV_TRACE_VALUE_CHARS, jevSplitEvent } from "@/lib/jev-stage/trace-events";
import {
  buildJevTraceView,
  formatJevInsightDebugLog,
  insightOwnsDesign,
  jevTraceTimeline,
  traceForInsight,
} from "@/lib/jev-stage/trace-view";
import { DESIGN_PLAN } from "@/lib/stage/design-schema";

const TURN_ID = "00000000-0000-4000-8000-000000000001";
const FIRST_ID = "00000000-0000-4000-8000-000000000002";
const SECOND_ID = "00000000-0000-4000-8000-000000000003";
const OTHER_ID = "00000000-0000-4000-8000-000000000004";
const MESSAGE = "File tide clock as an idea, then explain how a tide clock works";

const requests: JevStageRequestResult[] = [
  {
    id: FIRST_ID,
    text: "File tide clock as an idea",
    selected: { kind: "captures", confidence: 0.9, reason: "Jev p=0.90 (chosen)", args: {} },
    fellBack: false,
    fallbackReason: null,
    status: "ok",
    detail: null,
  },
  {
    id: SECOND_ID,
    text: "explain how a tide clock works",
    selected: { kind: "respond", confidence: 0.8, reason: "Jev p=0.80 (chosen)", args: {} },
    fellBack: false,
    fallbackReason: null,
    status: "error",
    detail: "Nothing came back.",
  },
];

function insight(overrides: Partial<JevStageTurnInsight> = {}): JevStageTurnInsight {
  const selected = requests[0]!.selected;

  return withCallSummary({
    turnId: TURN_ID,
    at: new Date(0).toISOString(),
    userMessage: MESSAGE,
    selected,
    candidates: [selected],
    fellBack: false,
    fallbackReason: null,
    routerMs: 4,
    outcome: "ok",
    outcomeDetail: null,
    calls: [],
    eval: { signal: null, note: null },
    ...overrides,
  });
}

function split(overrides: Partial<JevStageSplit> = {}): JevStageSplit {
  return {
    requests: [
      { id: FIRST_ID, start: 0, end: 26, text: "File tide clock as an idea" },
      { id: SECOND_ID, start: 33, end: 63, text: "explain how a tide clock works" },
    ],
    source: "split",
    reason: null,
    ms: 12.6,
    model: "test/splitter",
    usage: { inputTokens: 210, outputTokens: 18 },
    costUsd: 0.0004,
    ...overrides,
  };
}

afterEach(cleanup);

describe("request schemas", () => {
  test("an insight parses with and without requests and design ids", () => {
    const older = JevStageTurnInsightSchema.parse(insight());
    const divided = JevStageTurnInsightSchema.parse(insight({ requests, designIds: [OTHER_ID] }));

    expect(older.requests).toBeUndefined();
    expect(older.designIds).toBeUndefined();
    expect(divided.requests).toEqual(requests);
    expect(divided.designIds).toEqual([OTHER_ID]);
  });

  test("a request id that is not a UUID is rejected", () => {
    const result = JevStageTurnInsightSchema.safeParse(
      insight({ requests: [{ ...requests[0]!, id: "turn:r0" }] })
    );

    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["requests", 0, "id"]]);
  });

  test("the route event parses with and without requests", () => {
    const selected = requests[0]!.selected;
    const event = {
      type: "route" as const,
      turnId: TURN_ID,
      selected,
      candidates: [selected],
      fellBack: false,
      fallbackReason: null,
      routerMs: 4,
    };
    // A request that hasn't run yet has no status.
    const routes = requests.map((request) => JevStageRequestRouteSchema.parse(request));

    expect(JevStageStreamEventSchema.parse(event)).toEqual(event);
    expect(JevStageStreamEventSchema.parse({ ...event, requests: routes })).toEqual({
      ...event,
      requests: routes,
    });
  });
});

describe("split trace", () => {
  test("the split event parses and summarizes long request text", () => {
    const long = `Explain tide clocks. ${"Cover the moon and the harbour. ".repeat(12)}`;
    const event = jevSplitEvent(
      5,
      split({
        requests: [
          { id: FIRST_ID, start: 0, end: long.length, text: long },
          { id: SECOND_ID, start: long.length, end: long.length + 17, text: "show the overview" },
        ],
      })
    );

    expect(JevStageTraceEventSchema.parse(event)).toEqual(event);
    expect(event).toMatchObject({ ms: 13, inputTokens: 210, outputTokens: 18, costUsd: 0.0004 });
    expect(event.requests[0]!.text).toHaveLength(JEV_TRACE_VALUE_CHARS);
    expect(event.requests[0]!.text.endsWith("…")).toBe(true);
    expect(event.requests[1]).toEqual({ id: SECOND_ID, text: "show the overview" });
  });

  test("a split message gets a row before the Jev decision", () => {
    const { rows } = jevTraceTimeline(
      buildJevTraceView([jevSplitEvent(13, split()), { kind: "jev.start", t: 13 }])
    );

    expect(rows.map((row) => row.kind)).toEqual(["split", "jev"]);
    expect(rows[0]).toMatchObject({
      title: "Split into 2 requests",
      detail: "File tide clock as an idea · explain how a tide clock works",
      status: "done",
    });
  });

  test("a split that fell back shows a failed row with the reason", () => {
    const fallback = split({
      requests: [{ id: FIRST_ID, start: 0, end: MESSAGE.length, text: MESSAGE }],
      source: "fallback",
      reason: "split timed out",
    });
    const { rows } = jevTraceTimeline(
      buildJevTraceView([jevSplitEvent(13, fallback), { kind: "jev.start", t: 13 }])
    );

    expect(rows.map((row) => row.kind)).toEqual(["split", "jev"]);
    expect(rows[0]).toMatchObject({ status: "failed", detail: "split timed out" });
  });

  test("a trace with no split event has no split row", () => {
    const { rows } = jevTraceTimeline(buildJevTraceView([{ kind: "jev.start", t: 0 }]));

    expect(rows.map((row) => row.kind)).toEqual(["jev"]);
  });
});

describe("design jobs from a split turn", () => {
  test("an insight owns its turn id and its listed design ids, and nothing else", () => {
    const owner = { turnId: TURN_ID, designIds: [FIRST_ID, SECOND_ID] };

    expect(insightOwnsDesign(owner, TURN_ID)).toBe(true);
    expect(insightOwnsDesign(owner, FIRST_ID)).toBe(true);
    expect(insightOwnsDesign(owner, SECOND_ID)).toBe(true);
    expect(insightOwnsDesign(owner, OTHER_ID)).toBe(false);
    expect(insightOwnsDesign({ turnId: TURN_ID }, TURN_ID)).toBe(true);
    expect(insightOwnsDesign({ turnId: TURN_ID }, FIRST_ID)).toBe(false);
  });

  test("the designer records its calls on the turn that lists the job", async () => {
    let bundle = emptyJevStageBundle();
    const unrelated = insight({ turnId: OTHER_ID });

    bundle.stage.design = {
      id: FIRST_ID,
      brief: "Show how a tide clock works.",
      status: "working",
      phase: "queued",
      startedAt: new Date().toISOString(),
    };
    bundle.insights = [insight({ designIds: [FIRST_ID] }), unrelated];

    await runJevStageDesign({ ownerId: "owner", clerkUserId: "clerk" }, FIRST_ID, {
      rank: async () => [],
      acquire: async () => "lease-token",
      release: async () => undefined,
      mutate: async (_ownerId: string, update: (current: typeof bundle) => typeof bundle) => {
        bundle = update(bundle);
        return bundle;
      },
      generate: async ({ brief, observeAttempt }) => {
        observeAttempt?.({
          model: "test",
          instructions: "Use a note.",
          stageContext: "Synthetic Stage context.",
          brief,
          correction: "",
        })({ inputTokens: 100, outputTokens: 50, cachedInputTokens: 42 }, true);

        return {
          model: "test",
          usage: { inputTokens: 100, outputTokens: 50 },
          plan: DESIGN_PLAN.parse({
            fresh: true,
            operations: [
              {
                operation: "upsert",
                kind: "note",
                title: "Tide clock",
                targetId: null,
                rect: null,
                view: null,
                text: "One turn of the hand follows one tide cycle.",
                code: null,
                block: null,
                url: null,
                ingredients: null,
                steps: null,
              },
            ],
          }),
        };
      },
    });

    const [owner, other] = bundle.insights;

    expect(bundle.stage.design).toBeNull();
    expect(bundle.stage.widgets).toMatchObject([{ kind: "note", title: "Tide clock" }]);
    expect(owner!.turnId).toBe(TURN_ID);
    expect(owner!.calls).toMatchObject([{ operation: "design", inputTokens: 100 }]);
    expect(owner!.totals.cachedInputTokens).toBe(42);
    expect(buildJevTraceView(traceForInsight(owner!)).hops.at(-1)?.operation).toBe("design");
    expect(other).toEqual(unrelated);
  });
});

test("the debug log lists each request with its status", () => {
  const divided = insight({ requests });
  const log = formatJevInsightDebugLog({
    insight: divided,
    trace: buildJevTraceView(traceForInsight(divided)),
  });

  expect(log).toContain("## Requests");
  expect(log).toContain("1. captures (0.90) · ok\n   File tide clock as an idea");
  expect(log).toContain(
    "2. respond (0.80) · error — Nothing came back.\n   explain how a tide clock works"
  );
});

test("one approval policy shared by two requests allows one automatic write", () => {
  const message = "Move COA-123 to In Review, then create a rabbit hole about caves";
  const newPolicy = () => createJevApprovalPolicy("openai/gpt-5-mini", message);
  const moveTicket = ["ergon_save_issue", { id: "COA-123", state: "In Review" }, true] as const;
  const createHole = ["create_rabbit_hole", { query: "How do caves form?" }, true] as const;

  // Each write is routine on its own, so only sharing the policy can hold the second one back.
  expect(newPolicy()(...moveTicket)).toBeNull();
  expect(newPolicy()(...createHole)).toBeNull();

  const shared = newPolicy();

  expect(shared(...moveTicket)).toBeNull();
  expect(shared(...createHole)).not.toBeNull();
});

describe("requests in the Insight panel", () => {
  function renderPanel(entry: JevStageTurnInsight) {
    const view = render(
      <Dialog.Root open={false}>
        <JevStageInsightPanel insights={[entry]} onEval={async () => undefined} />
      </Dialog.Root>
    );

    return within(view.container);
  }

  test("each request shows its text, and a failed one says so", () => {
    const list = renderPanel(insight({ requests })).getByRole("list", { name: "Requests" });
    const [first, second] = within(list).getAllByRole("listitem");

    expect(within(list).getAllByRole("listitem")).toHaveLength(2);
    expect(first!.textContent).toContain("File tide clock as an idea");
    expect(first!.textContent).toContain("done");
    expect(first!.textContent).not.toContain("failed");
    expect(second!.textContent).toContain("explain how a tide clock works");
    expect(second!.textContent).toContain("failed · Nothing came back.");
  });

  test("a turn that was not split has no request list", () => {
    const panel = renderPanel(insight());

    expect(panel.getByRole("list", { name: "Timeline" })).toBeTruthy();
    expect(panel.queryByRole("list", { name: "Requests" })).toBeNull();
  });
});
