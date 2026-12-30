import { describe, expect, test } from "bun:test";

import { normalizeTypingAnswers } from "@/lib/experiments/jev-typing/questions";
import {
  DRAFT_MARKER,
  framedStreamDraft,
  STREAM_FIXTURES,
} from "@/lib/experiments/steer-or-queue/fixtures";

describe("steer or queue", () => {
  test("the draft comes last, so the word gate and tail trim act on it", () => {
    const framed = framedStreamDraft(STREAM_FIXTURES[0], "actually make it two days");

    expect(framed.endsWith("actually make it two days")).toBe(true);
    expect(framed.split(DRAFT_MARKER).at(-1)).toBe("actually make it two days");
    expect(framed).toContain(STREAM_FIXTURES[0].reply);
  });

  test("the stream preset answers steer or queue", () => {
    const [action] = normalizeTypingAnswers("stream", {
      action: { choice: "steer", probabilities: { steer: 0.8, queue: 0.2 } },
    });

    expect(action?.value).toBe("steer");
    expect(action?.options.map((o) => o.key)).toEqual(["steer", "queue"]);
  });
});
