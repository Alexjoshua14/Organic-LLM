import { describe, expect, test } from "bun:test";

import { JEV_STAGE_MAX_REQUESTS } from "@/lib/jev-stage/constants";
import {
  resolveRequestSpans,
  shouldSkipSplit,
  splitJevStageMessage,
  type JevStageSplit,
  type SplitGenerate,
} from "@/lib/jev-stage/split";

const MESSAGE = "Clear the board, then show the overview";
const QUOTES = ["Clear the board", "show the overview"];

/** The text each span cuts from the message, or null when the quotes were rejected. */
function resolvedTexts(message: string, quotes: string[], maxRequests?: number): string[] | null {
  const spans = resolveRequestSpans(message, quotes, maxRequests);

  return spans?.map(({ start, end }) => message.slice(start, end)) ?? null;
}

// Every rejection below sits beside a version that must resolve, so rejecting everything fails.
describe("resolveRequestSpans", () => {
  test("two exact quotes resolve to half-open offsets", () => {
    expect(resolveRequestSpans(MESSAGE, QUOTES)).toEqual([
      { start: 0, end: 15 },
      { start: 22, end: 39 },
    ]);
    expect(resolvedTexts(MESSAGE, QUOTES)).toEqual(QUOTES);
  });

  test("accepts whitespace, punctuation and joining words between quotes", () => {
    const separators = [
      " ",
      "\n",
      "\n\n",
      ", ",
      "; ",
      ". ",
      ".\n",
      " and ",
      " then ",
      " and then ",
      " also ",
      " plus ",
      ", and ",
      ", and then ",
      "; also ",
    ];

    for (const separator of separators) {
      const texts = resolvedTexts(QUOTES.join(separator), QUOTES);

      expect({ separator, texts }).toEqual({ separator, texts: QUOTES });
    }
  });

  test("offsets count UTF-16 units when an emoji comes before the second request", () => {
    const message = "File 🌊 tide clock, then show the overview";
    const quotes = ["File 🌊 tide clock", "show the overview"];

    expect(resolveRequestSpans(message, quotes)).toEqual([
      { start: 0, end: 18 },
      { start: 25, end: 42 },
    ]);
    expect(resolvedTexts(message, quotes)).toEqual(quotes);
  });

  test("a repeated phrase resolves to successive occurrences", () => {
    expect(
      resolveRequestSpans("refresh recall, then refresh recall", ["refresh recall", "refresh recall"])
    ).toEqual([
      { start: 0, end: 14 },
      { start: 21, end: 35 },
    ]);
  });

  test("allows sentence punctuation and whitespace after the last quote", () => {
    for (const ending of [".", "!", "?", "...", " ", "\n", ".\n"]) {
      const texts = resolvedTexts(`${MESSAGE}${ending}`, QUOTES);

      expect({ ending, texts }).toEqual({ ending, texts: QUOTES });
    }
  });

  test("rejects an invented quote", () => {
    expect(resolvedTexts(MESSAGE, QUOTES)).toEqual(QUOTES);
    expect(resolveRequestSpans(MESSAGE, [...QUOTES, "search the web"])).toBeNull();
    expect(resolveRequestSpans(MESSAGE, ["search the web", "show the overview"])).toBeNull();
  });

  test("rejects a reworded quote", () => {
    expect(resolvedTexts(MESSAGE, QUOTES)).toEqual(QUOTES);
    expect(resolveRequestSpans(MESSAGE, ["Empty the board", "show the overview"])).toBeNull();
    expect(resolveRequestSpans(MESSAGE, ["Clear the board", "show overview"])).toBeNull();
  });

  test("rejects a quote whose case changed", () => {
    expect(resolvedTexts(MESSAGE, QUOTES)).toEqual(QUOTES);
    expect(resolveRequestSpans(MESSAGE, ["clear the board", "show the overview"])).toBeNull();
    expect(resolveRequestSpans(MESSAGE, ["Clear the board", "Show the overview"])).toBeNull();
  });

  test("rejects a blank quote even when the message contains that whitespace", () => {
    const message = "Clear the board   show the overview";

    expect(resolvedTexts(message, QUOTES)).toEqual(QUOTES);
    expect(resolveRequestSpans(message, ["Clear the board", "", "show the overview"])).toBeNull();
    expect(resolveRequestSpans(message, ["Clear the board", " ", "show the overview"])).toBeNull();
    expect(resolveRequestSpans(message, [...QUOTES, ""])).toBeNull();
  });

  test("rejects an empty list of quotes", () => {
    expect(resolvedTexts(MESSAGE, QUOTES)).toEqual(QUOTES);
    expect(resolveRequestSpans(MESSAGE, [])).toBeNull();
  });

  test("rejects reordered quotes", () => {
    expect(resolvedTexts(MESSAGE, QUOTES)).toEqual(QUOTES);
    expect(resolveRequestSpans(MESSAGE, [...QUOTES].reverse())).toBeNull();
  });

  test("rejects overlapping quotes", () => {
    expect(resolvedTexts(MESSAGE, QUOTES)).toEqual(QUOTES);
    expect(resolveRequestSpans(MESSAGE, ["Clear the board, then show", "show the overview"])).toBeNull();
    expect(resolveRequestSpans(MESSAGE, [MESSAGE, "show the overview"])).toBeNull();
  });

  test("rejects more quotes than the limit", () => {
    const quotes = Array.from({ length: JEV_STAGE_MAX_REQUESTS + 1 }, (_, i) => `file idea ${i}`);
    const allowed = quotes.slice(0, JEV_STAGE_MAX_REQUESTS);

    expect(resolvedTexts(allowed.join(", "), allowed)).toEqual(allowed);
    expect(resolveRequestSpans(quotes.join(", "), quotes)).toBeNull();
    expect(resolvedTexts(MESSAGE, QUOTES, 2)).toEqual(QUOTES);
    expect(resolveRequestSpans(MESSAGE, QUOTES, 1)).toBeNull();
  });

  test("rejects quotes that drop a negation", () => {
    const leading = "Don't clear the board, then show the overview";
    const between = "Clear the board, don't show the overview";

    expect(resolvedTexts(leading, ["Don't clear the board", "show the overview"])).toEqual([
      "Don't clear the board",
      "show the overview",
    ]);
    expect(resolveRequestSpans(leading, ["clear the board", "show the overview"])).toBeNull();
    expect(resolvedTexts(between, ["Clear the board", "don't show the overview"])).toEqual([
      "Clear the board",
      "don't show the overview",
    ]);
    expect(resolveRequestSpans(between, QUOTES)).toBeNull();
  });

  test("rejects quotes that drop a middle request", () => {
    const message = "Clear the board, file tide clock as an idea, then show the overview";
    const all = ["Clear the board", "file tide clock as an idea", "show the overview"];

    expect(resolvedTexts(message, all)).toEqual(all);
    expect(resolveRequestSpans(message, QUOTES)).toBeNull();
  });

  test("rejects quotes that drop a trailing constraint", () => {
    const message = "Show the overview and list my notes, but only the short ones";
    const complete = ["Show the overview", "list my notes, but only the short ones"];

    expect(resolvedTexts(message, complete)).toEqual(complete);
    expect(resolveRequestSpans(message, ["Show the overview", "list my notes"])).toBeNull();
  });

  test("rejects quotes that drop a condition word between them", () => {
    const quotes = ["Clear the board", "the overview is empty"];

    expect(resolvedTexts(quotes.join(" and "), quotes)).toEqual(quotes);
    expect(resolveRequestSpans(quotes.join(" if "), quotes)).toBeNull();
    expect(resolveRequestSpans(quotes.join(" unless "), quotes)).toBeNull();
  });
});

describe("shouldSkipSplit", () => {
  test("skips messages that are certainly one request", () => {
    for (const message of ["hi", "Thanks!", "Clear the board."]) {
      expect({ message, skipped: shouldSkipSplit(message) }).toEqual({ message, skipped: true });
    }
  });

  test("does not skip a message that starts like a single request but asks for more", () => {
    expect(shouldSkipSplit("Clear the board.")).toBe(true);

    for (const message of [
      "File tide clock as an idea, then show the overview",
      "Thanks, now clear the board",
      "Clear the board then show the overview",
      "clear it, show all",
    ]) {
      expect({ message, skipped: shouldSkipSplit(message) }).toEqual({ message, skipped: false });
    }
  });
});

describe("splitJevStageMessage", () => {
  const message = "File tide clock as an idea, then show the overview";
  const quotes = ["File tide clock as an idea", "show the overview"];
  const usage = { inputTokens: 210, outputTokens: 18 };
  const answer =
    (value: unknown): SplitGenerate =>
    async () => ({ quotes: value, model: "test/splitter", usage, costUsd: 0.0004 });

  function expectWholeMessage(split: JevStageSplit, original: string) {
    expect(split.requests).toHaveLength(1);
    expect(split.requests[0]).toMatchObject({ start: 0, end: original.length, text: original });
  }

  test("a skipped message never calls the model", async () => {
    let calls = 0;
    const split = await splitJevStageMessage({
      message: "Clear the board.",
      generate: async (args) => {
        calls += 1;

        return answer(["Clear the board"])(args);
      },
    });

    expect(calls).toBe(0);
    expect(split.source).toBe("skipped");
    expectWholeMessage(split, "Clear the board.");
    expect(split.model).toBeNull();
    expect(split.costUsd).toBe(0);
  });

  test("a valid answer becomes separate requests cut from the message", async () => {
    const split = await splitJevStageMessage({ message, generate: answer(quotes) });
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

    expect(split.source).toBe("split");
    expect(split.reason).toBeNull();
    expect(split.requests.map((request) => request.text)).toEqual(quotes);
    for (const request of split.requests) {
      expect(request.id).toMatch(uuid);
      expect(request.text).toBe(message.slice(request.start, request.end));
    }
    expect(new Set(split.requests.map((request) => request.id)).size).toBe(2);
    expect(split.model).toBe("test/splitter");
    expect(split.usage).toEqual(usage);
    expect(split.costUsd).toBe(0.0004);
  });

  test("a single quote keeps the whole message, including text outside the quote", async () => {
    const single = "File tide clock as an idea.\n";
    const split = await splitJevStageMessage({
      message: single,
      generate: answer(["File tide clock as an idea"]),
    });

    expect(split.source).toBe("split");
    expectWholeMessage(split, single);
  });

  test("a failed model call keeps the whole message", async () => {
    const split = await splitJevStageMessage({
      message,
      generate: async () => {
        throw new Error("model unavailable");
      },
    });

    expect(split.source).toBe("fallback");
    expect(split.reason).toBe("model unavailable");
    expectWholeMessage(split, message);
    expect(split.costUsd).toBe(0);
  });

  test("a model call that never settles and ignores its signal still times out", async () => {
    const split = await splitJevStageMessage({
      message,
      timeoutMs: 20,
      generate: () => new Promise(() => {}),
    });

    expect(split.source).toBe("fallback");
    expect(split.reason).toBeTruthy();
    expectWholeMessage(split, message);
  });

  test("quotes of the wrong shape keep the whole message and still report their cost", async () => {
    for (const malformed of [undefined, quotes.join("\n"), { quotes }, [quotes[0], 7]]) {
      const split = await splitJevStageMessage({ message, generate: answer(malformed) });

      expect(split.source).toBe("fallback");
      expect(split.reason).toBeTruthy();
      expectWholeMessage(split, message);
      expect(split.usage).toEqual(usage);
      expect(split.costUsd).toBe(0.0004);
    }
  });

  test("quotes that fail validation keep the whole message and still report their cost", async () => {
    const trusted = await splitJevStageMessage({ message, generate: answer(quotes) });
    const rejected = await splitJevStageMessage({
      message,
      generate: answer(["File tide clock", "show the overview"]),
    });

    expect(trusted.source).toBe("split");
    expect(rejected.source).toBe("fallback");
    expect(rejected.reason).toBeTruthy();
    expectWholeMessage(rejected, message);
    expect(rejected.usage).toEqual(usage);
    expect(rejected.costUsd).toBe(0.0004);
  });
});
