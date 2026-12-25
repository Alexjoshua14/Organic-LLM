import { describe, expect, test } from "bun:test";

import { SPEAK_REALTIME_MAX_OUTPUT_TOKENS } from "@/lib/speak/realtime-session-config";

describe("SPEAK_REALTIME_MAX_OUTPUT_TOKENS", () => {
  test("is 2,000 — room for a walk-through without becoming a target", () => {
    expect(SPEAK_REALTIME_MAX_OUTPUT_TOKENS).toBe(2_000);
  });
});
