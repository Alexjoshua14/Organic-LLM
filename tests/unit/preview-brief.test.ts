import { describe, expect, test } from "bun:test";

import {
  briefPathLabel,
  curateBriefPrs,
  humanBriefTitle,
  type BriefPr,
} from "@/lib/release-notes/preview-brief";

function pr(partial: Partial<BriefPr> & Pick<BriefPr, "number" | "title">): BriefPr {
  return {
    sha: "deadbeef",
    description: null,
    path: null,
    prUrl: `https://github.com/Alexjoshua14/Organic-LLM/pull/${partial.number}`,
    ...partial,
  };
}

describe("humanBriefTitle", () => {
  test("strips conventional commits, tickets, and audit noise", () => {
    expect(humanBriefTitle("feat: Rabbit Hole composer docking")).toBe(
      "Rabbit Hole composer docking"
    );
    expect(humanBriefTitle("COA-897: Admin release brief")).toBe("Admin release brief");
    expect(humanBriefTitle("fix: audit #33 first pass")).toBe("First pass");
    expect(humanBriefTitle("chore(deps): bump left-pad (COA-100)")).toBe("Bump left-pad");
  });

  test("keeps a plain title intact", () => {
    expect(humanBriefTitle("Thread tuning pin")).toBe("Thread tuning pin");
  });
});

describe("curateBriefPrs", () => {
  test("promotes tryable work as the lead and sorts newer first", () => {
    const curated = curateBriefPrs([
      pr({ number: 33, title: "audit #33 leftover", path: null }),
      pr({ number: 190, title: "Older tryable", path: "/sandbox/platform" }),
      pr({ number: 206, title: "Newer tryable", path: "/rabbitholes" }),
      pr({ number: 210, title: "Reference only", path: null }),
    ]);

    expect(curated.lead?.number).toBe(206);
    expect(curated.rest.map((entry) => entry.number)).toEqual([190, 210, 33]);
  });

  test("falls back to newest when nothing is tryable", () => {
    const curated = curateBriefPrs([
      pr({ number: 33, title: "Old" }),
      pr({ number: 99, title: "New" }),
    ]);

    expect(curated.lead?.number).toBe(99);
    expect(curated.rest.map((entry) => entry.number)).toEqual([33]);
  });
});

describe("briefPathLabel", () => {
  test("uses the leaf segment", () => {
    expect(briefPathLabel("/rabbitholes")).toBe("rabbitholes");
    expect(briefPathLabel("/sandbox/subagents/cards")).toBe("cards");
    expect(briefPathLabel("/settings?tab=connectors")).toBe("settings");
  });
});
