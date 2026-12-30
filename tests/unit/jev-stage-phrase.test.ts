import { describe, expect, test } from "bun:test";

import { JEV_STAGE_PHRASE_CONTEXT_CHARS } from "@/lib/jev-stage/constants";
import { directToolNeedsPhrase, leanPhraseContext } from "@/lib/jev-stage/phrase";

describe("jev-stage phrase hop helpers", () => {
  test("only public web search needs a phrase callback", () => {
    expect(directToolNeedsPhrase("recall")).toBe(false);
    expect(directToolNeedsPhrase("memory_search")).toBe(false);
    expect(directToolNeedsPhrase("web_search")).toBe(true);
    expect(directToolNeedsPhrase("orchestrate")).toBe(false);
    expect(directToolNeedsPhrase("specialists")).toBe(false);
  });

  test("leanPhraseContext stays inside the token budget cap", () => {
    const context = leanPhraseContext("web_search", {
      query: "public weather",
      items: Array.from({ length: 20 }, (_, index) => `result-${index}-${"x".repeat(200)}`),
    });

    expect(context.length).toBeLessThanOrEqual(JEV_STAGE_PHRASE_CONTEXT_CHARS);
    expect(context).toContain("web_search");
  });
});
