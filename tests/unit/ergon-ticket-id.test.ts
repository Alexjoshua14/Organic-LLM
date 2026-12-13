import { describe, expect, test } from "bun:test";

import {
  extractGithubPullRefs,
  parseErgonTicketId,
  splitErgonTicketMentions,
} from "@/lib/chat/ergon-ticket-id";

describe("parseErgonTicketId", () => {
  test("accepts and uppercases identifiers", () => {
    expect(parseErgonTicketId("coa-902")).toBe("COA-902");
    expect(parseErgonTicketId(" ATLAS-4 ")).toBe("ATLAS-4");
  });

  test("rejects non-identifiers", () => {
    expect(parseErgonTicketId("not-a-ticket")).toBeNull();
    expect(parseErgonTicketId("COA")).toBeNull();
    expect(parseErgonTicketId("https://example.com/COA-1")).toBeNull();
    expect(parseErgonTicketId(12)).toBeNull();
  });
});

describe("splitErgonTicketMentions", () => {
  test("splits several ids from prose and bold-friendly plain text", () => {
    expect(splitErgonTicketMentions("See COA-902 and COA-914 please.")).toEqual([
      { kind: "text", value: "See " },
      { kind: "ticket", id: "COA-902" },
      { kind: "text", value: " and " },
      { kind: "ticket", id: "COA-914" },
      { kind: "text", value: " please." },
    ]);
  });

  test("model names, technical references, URLs and ordinary words are not tickets", () => {
    const plain = "GPT-6.3, COVID-19, UTF-8, SHA-256, abc-12 and https://example.com/COA-432";
    expect(splitErgonTicketMentions(plain)).toEqual([{ kind: "text", value: plain }]);
    expect(splitErgonTicketMentions("coa-42")).toEqual([{ kind: "ticket", id: "COA-42" }]);
  });

  test("leaves ordinary text alone", () => {
    expect(splitErgonTicketMentions("No tickets here.")).toEqual([
      { kind: "text", value: "No tickets here." },
    ]);
  });
});

describe("extractGithubPullRefs", () => {
  test("reconstructs safe GitHub pull URLs and dedupes", () => {
    const refs = extractGithubPullRefs(
      "See https://github.com/Alexjoshua14/Organic-LLM/pull/218 and again https://github.com/Alexjoshua14/Organic-LLM/pull/218",
      "Also https://user:pass@github.com/evil/repo/pull/1 and javascript:alert(1)"
    );

    expect(refs).toEqual([
      {
        owner: "Alexjoshua14",
        repo: "Organic-LLM",
        number: 218,
        url: "https://github.com/Alexjoshua14/Organic-LLM/pull/218",
      },
    ]);
  });
});
