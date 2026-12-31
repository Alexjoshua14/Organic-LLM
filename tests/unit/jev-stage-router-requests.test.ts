import { describe, expect, test } from "bun:test";

import { JEV_STAGE_CONFIDENCE_FLOOR } from "@/lib/jev-stage/constants";
import { routeJevStageRequests } from "@/lib/jev-stage/router";
import type { StageRequest } from "@/lib/jev-stage/split";
import type { JevGenerate } from "@/lib/llm/jev";
import { emptyStageState } from "@/lib/stage/schema";
import { ORGANIC_STAGE_VIEW } from "@/lib/stage/view-schema";

/** Cuts each request from the message in order, as the splitter does. */
function requestsFrom(message: string, texts: string[]): StageRequest[] {
  let cursor = 0;

  return texts.map((text) => {
    const start = message.indexOf(text, cursor);

    if (start < 0) throw new Error(`"${text}" is not in the message`);
    cursor = start + text.length;

    return { id: crypto.randomUUID(), start, end: cursor, text: message.slice(start, cursor) };
  });
}

const pick = (choice: string, probability = 0.9) => ({
  type: "choice",
  choice,
  probabilities: { [choice]: probability },
});

const MESSAGE =
  "File tide clock as an idea, look up moss lamp prices, then tell me which is easier to build";
const TEXTS = [
  "File tide clock as an idea",
  "look up moss lamp prices",
  "tell me which is easier to build",
];

describe("jev-stage router for several requests", () => {
  test("three requests make one Jev call with one action question each", async () => {
    const asked: Parameters<JevGenerate>[0]["questions"][] = [];

    await routeJevStageRequests({
      requests: requestsFrom(MESSAGE, TEXTS),
      message: MESSAGE,
      summary: "",
      knowledgeHint: "",
      generate: async ({ questions }) => {
        asked.push(questions);

        return {
          answers: {
            r0_action: pick("captures"),
            r1_action: pick("web_search"),
            r2_action: pick("respond"),
          },
        };
      },
    });

    expect(asked).toHaveLength(1);
    expect(Object.keys(asked[0]!).sort()).toEqual(["r0_action", "r1_action", "r2_action"]);
    for (const question of Object.values(asked[0]!)) {
      expect(question).toMatchObject({ type: "choice" });
      expect(Object.keys((question as { criteria: object }).criteria)).toContain("orchestrate");
    }
  });

  test("answers are matched by name when they come back in reverse order", async () => {
    const requests = requestsFrom(MESSAGE, TEXTS);
    const result = await routeJevStageRequests({
      requests,
      message: MESSAGE,
      summary: "",
      knowledgeHint: "",
      generate: async () => ({
        answers: {
          r2_action: pick("respond", 0.7),
          r1_action: pick("web_search", 0.8),
          r0_action: pick("captures", 0.9),
        },
      }),
    });

    expect(result.source).toBe("jev");
    expect(result.routed).toHaveLength(3);
    expect(result.routed.map((entry) => entry.request)).toEqual(requests);
    expect(result.routed.map((entry) => entry.selected.kind)).toEqual([
      "captures",
      "web_search",
      "respond",
    ]);
    expect(result.routed.map((entry) => entry.choice)).toEqual([
      "captures",
      "web_search",
      "respond",
    ]);
    expect(result.routed.map((entry) => entry.selected.confidence)).toEqual([0.9, 0.8, 0.7]);
    expect(result.routed.map((entry) => entry.source)).toEqual(["jev", "jev", "jev"]);
  });

  test("each action's args come from its own request, not the full message", async () => {
    const { routed } = await routeJevStageRequests({
      requests: requestsFrom(MESSAGE, TEXTS),
      message: MESSAGE,
      summary: "",
      knowledgeHint: "",
      generate: async () => ({
        answers: {
          r0_action: pick("captures"),
          r1_action: pick("web_search"),
          r2_action: pick("designer_brief"),
        },
      }),
    });

    expect(routed.map((entry) => entry.selected.args)).toEqual([
      { captures: [{ text: "File tide clock as an idea" }] },
      { query: "look up moss lamp prices" },
      { brief: "tell me which is easier to build" },
    ]);
  });

  test("Jev sees the full message, each request's text and which request a question is about", async () => {
    let sent: Pick<Parameters<JevGenerate>[0], "state" | "questions"> | undefined;
    const result = await routeJevStageRequests({
      requests: requestsFrom(MESSAGE, TEXTS),
      message: MESSAGE,
      summary: "",
      knowledgeHint: "",
      stage: emptyStageState(),
      activeWorkers: [{ turnId: crypto.randomUUID(), goal: "Compare walking routes" }],
      generate: async ({ state, questions }) => {
        sent = { state, questions };

        return {
          answers: {
            r0_action: pick("captures"),
            r1_action: pick("web_search"),
            r2_action: pick("respond"),
          },
        };
      },
    });
    const state = JSON.stringify(sent!.state);
    // The message already contains every request, so look for the requests outside it.
    const outsideMessage = state.replace(MESSAGE, "");

    expect(state).toContain(MESSAGE);
    for (const text of TEXTS) expect(outsideMessage).toContain(text);

    expect(Object.keys(sent!.questions)).toEqual(
      expect.arrayContaining(["r1_action", "r1_view", "r1_correction"])
    );
    for (const [name, question] of Object.entries(sent!.questions)) {
      expect((question as { instructions: string }).instructions).toContain(name.split("_")[0]!);
    }
    expect(result.request).toEqual(sent as typeof result.request);
  });

  test("a missing or invalid answer falls back to respond for that request only", async () => {
    const invalidAnswers: Record<string, unknown>[] = [{}, { r1_action: pick("teleport") }];

    for (const invalid of invalidAnswers) {
      const { routed } = await routeJevStageRequests({
        requests: requestsFrom(MESSAGE, TEXTS),
        message: MESSAGE,
        summary: "",
        knowledgeHint: "",
        generate: async () => ({
          answers: { r0_action: pick("captures"), ...invalid, r2_action: pick("orchestrate") },
        }),
      });

      expect(routed.map((entry) => entry.selected.kind)).toEqual([
        "captures",
        "respond",
        "orchestrate",
      ]);
      expect(routed.map((entry) => entry.source)).toEqual(["jev", "fallback", "jev"]);
      expect(routed.map((entry) => entry.fellBack)).toEqual([false, true, false]);
      expect(routed[1]?.choice).toBeNull();
      expect(routed[1]?.fallbackReason).toBeTruthy();
    }
  });

  test("a failed call falls back to one respond per request", async () => {
    const requests = requestsFrom(MESSAGE, TEXTS);
    const result = await routeJevStageRequests({
      requests,
      message: MESSAGE,
      summary: "",
      knowledgeHint: "",
      generate: async () => {
        throw new Error("timeout");
      },
    });

    expect(result.source).toBe("fallback");
    expect(result.costUsd).toBe(0);
    expect(result.usage).toEqual({ inputTokens: 0, outputTokens: 0 });
    expect(result.routed.map((entry) => entry.request)).toEqual(requests);
    for (const entry of result.routed) {
      expect(entry.selected.kind).toBe("respond");
      expect(entry.source).toBe("fallback");
      expect(entry.fellBack).toBe(true);
      expect(entry.choice).toBeNull();
    }
  });

  test("the confidence floor applies to each request on its own", async () => {
    const { routed } = await routeJevStageRequests({
      requests: requestsFrom(MESSAGE, TEXTS),
      message: MESSAGE,
      summary: "",
      knowledgeHint: "",
      generate: async () => ({
        answers: {
          r0_action: pick("captures", JEV_STAGE_CONFIDENCE_FLOOR - 0.01),
          r1_action: pick("web_search", JEV_STAGE_CONFIDENCE_FLOOR),
          r2_action: pick("respond", JEV_STAGE_CONFIDENCE_FLOOR - 0.1),
        },
      }),
    });

    expect(routed.map((entry) => entry.selected.kind)).toEqual([
      "respond",
      "web_search",
      "respond",
    ]);
    expect(routed.map((entry) => entry.fellBack)).toEqual([true, false, false]);
    // Jev did answer the first request; the floor only overruled its choice.
    expect(routed[0]?.source).toBe("jev");
    expect(routed[0]?.choice).toBe("captures");
  });

  test("navigation commands skip the view question and vaguer requests ask their own", async () => {
    const message =
      "show the overview, can we look at everything side by side, then could you put the home tab up";
    let questions: Parameters<JevGenerate>[0]["questions"] = {};
    const { routed } = await routeJevStageRequests({
      requests: requestsFrom(message, [
        "show the overview",
        "can we look at everything side by side",
        "could you put the home tab up",
      ]),
      message,
      summary: "",
      knowledgeHint: "",
      stage: emptyStageState(),
      generate: async (args) => {
        questions = args.questions;

        return {
          answers: {
            r0_action: pick("view_switch"),
            r1_action: pick("view_switch"),
            r2_action: pick("view_switch"),
            r1_view: pick("v1"),
            r2_view: pick("v0"),
          },
        };
      },
    });

    expect(Object.keys(questions).sort()).toEqual([
      "r0_action",
      "r1_action",
      "r1_view",
      "r2_action",
      "r2_view",
    ]);
    expect(Object.keys((questions.r1_view as { criteria: object }).criteria)).toEqual(["v0", "v1"]);
    expect(routed.map((entry) => entry.selected.args)).toEqual([
      { view: { kind: "overview", id: null } },
      { view: { kind: "overview", id: null } },
      { view: ORGANIC_STAGE_VIEW },
    ]);
  });

  test("view questions need a stage and correction questions need active workers", async () => {
    const message = "can we look at everything side by side, then use bike paths instead";
    const requests = requestsFrom(message, [
      "can we look at everything side by side",
      "use bike paths instead",
    ]);
    const activeWorkers = [{ turnId: crypto.randomUUID(), goal: "Compare walking routes" }];
    const askedWith = async (
      extra: Pick<Parameters<typeof routeJevStageRequests>[0], "stage" | "activeWorkers">
    ) => {
      let asked: string[] = [];

      await routeJevStageRequests({
        requests,
        message,
        summary: "",
        knowledgeHint: "",
        ...extra,
        generate: async ({ questions }) => {
          asked = Object.keys(questions).sort();

          return { answers: { r0_action: pick("respond"), r1_action: pick("respond") } };
        },
      });

      return asked;
    };

    expect(await askedWith({})).toEqual(["r0_action", "r1_action"]);
    expect(await askedWith({ activeWorkers: [] })).toEqual(["r0_action", "r1_action"]);
    expect(await askedWith({ stage: emptyStageState() })).toEqual([
      "r0_action",
      "r0_view",
      "r1_action",
      "r1_view",
    ]);
    expect(await askedWith({ activeWorkers })).toEqual([
      "r0_action",
      "r0_correction",
      "r1_action",
      "r1_correction",
    ]);
  });

  test("a correction targets a worker for its own request only", async () => {
    const message = "use bike paths for that comparison, then make the dinner one vegetarian";
    const requests = requestsFrom(message, [
      "use bike paths for that comparison",
      "make the dinner one vegetarian",
    ]);
    const routes = { turnId: crypto.randomUUID(), goal: "Compare walking routes" };
    const dinner = { turnId: crypto.randomUUID(), goal: "Look up dinner options" };
    const targets = async (first: unknown, second: unknown) => {
      const { routed } = await routeJevStageRequests({
        requests,
        message,
        summary: "",
        knowledgeHint: "",
        activeWorkers: [routes, dinner],
        generate: async () => ({
          answers: {
            r0_action: pick("respond"),
            r1_action: pick("respond"),
            r0_correction: first,
            r1_correction: second,
          },
        }),
      });

      return routed.map((entry) => entry.correctionTarget ?? null);
    };
    const independent = pick("independent", 0.95);

    expect(await targets(pick("worker0", 0.9), independent)).toEqual([routes.turnId, null]);
    expect(await targets(pick("worker0", 0.6), independent)).toEqual([null, null]);
    expect(await targets(independent, pick("worker1", 0.9))).toEqual([null, dinner.turnId]);
  });

  test("usage and cost are reported once for the whole batch", async () => {
    const result = await routeJevStageRequests({
      requests: requestsFrom(MESSAGE, TEXTS),
      message: MESSAGE,
      summary: "",
      knowledgeHint: "",
      generate: async () => ({
        answers: {
          r0_action: pick("captures"),
          r1_action: pick("web_search"),
          r2_action: pick("respond"),
        },
        usage: { inputTokens: 1800, outputTokens: 6 },
      }),
    });

    expect(result.usage).toEqual({ inputTokens: 1800, outputTokens: 6 });
    expect(result.costUsd).toBeCloseTo((1800 / 1_000_000) * 0.042, 10);
  });
});
