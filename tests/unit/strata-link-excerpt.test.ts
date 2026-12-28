import { describe, expect, test } from "bun:test";

import { linkExcerpt } from "@/lib/strata/link-excerpt";

describe("linkExcerpt", () => {
  test("skips navigation, notices and markup, and starts at the first real sentence", () => {
    const prose = "The guide covers pools that are newly built or altered after the rule.";

    expect(
      linkExcerpt(`# Pools [Home](https://x.test) menu here for you now. We use cookies to give you the best site. ${prose}`)
    ).toBe(prose);
  });

  test("is a contiguous slice, cut at a sentence or a word", () => {
    const text = `Alpha beta gamma delta epsilon zeta eta theta iota. ${"One two three four five six. ".repeat(40)}`;
    const long = `${"word ".repeat(200)}end.`;

    expect(linkExcerpt(text).endsWith(".")).toBe(true);
    expect(text).toContain(linkExcerpt(text));
    expect(linkExcerpt(long)).toMatch(/word…$/);
    for (const value of [text, long]) expect(linkExcerpt(value).length).toBeLessThanOrEqual(201);
  });

  test("doesn't start mid-sentence after an initial", () => {
    const text = "The U.S. Access Board issues guidelines for pools and spas across the country.";

    expect(linkExcerpt(text)).toBe(text);
  });

  test("falls back to the start of the text", () => {
    expect(linkExcerpt("Opening hours: 9 to 5")).toBe("Opening hours: 9 to 5");
    expect(linkExcerpt("潮だまり".repeat(200))).toBe(`${"潮だまり".repeat(50)}…`);
    expect(linkExcerpt("  ")).toBe("");
  });

  test("stays fast on hostile punctuation and very long pages", () => {
    const started = performance.now();

    linkExcerpt(`a${"!".repeat(120_000)}`);
    linkExcerpt("a.b".repeat(40_000));
    linkExcerpt("x".repeat(120_000));
    expect(performance.now() - started).toBeLessThan(500);
  });
});
