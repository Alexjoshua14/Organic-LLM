import { expect, test } from "bun:test";

import { createJevApprovalPolicy } from "@/lib/jev-stage/approval-policy";
import { strataResultPreview } from "@/lib/jev-stage/strata-result";

const search = {
  toolResults: [
    {
      toolName: "search_strata_pages",
      output: { results: [{ title: "Notebook", id: "private-id" }] },
    },
  ],
};

test("Stage shows matches by title and never replays a result across a correction", () => {
  expect(strataResultPreview([search])).toBe("• Notebook");
  expect(
    strataResultPreview([search, { experimental_steeringMessages: ["stop"], toolResults: [] }])
  ).toBe("");
  expect(
    strataResultPreview([
      search,
      { toolResults: [{ toolName: "read_strata_page", output: { ok: false } }] },
    ])
  ).toBe("");
});

test("Stage previews document sections without rendering settings or active Markdown", () => {
  const output = {
    ok: true,
    title: "Notebook",
    sections: [
      { key: "raw_text", content: "![note](https://example.com)" },
      { key: "refined_text", content: "A draft" },
      { key: "elaborated", content: "A synthesis" },
      { key: "ai_instructions", content: "Private instructions" },
    ],
  };
  const preview = strataResultPreview([
    search,
    { toolResults: [{ toolName: "read_strata_page", output }] },
  ]);
  expect(preview).toContain("Sources");
  expect(preview).toContain("Refined draft — A draft");
  expect(preview).toContain("Synthesis — A synthesis");
  expect(preview).not.toMatch(/Private|https:|!\[/);
});

test("showing Strata permits lookup but never authorizes replacing a section", () => {
  const policy = createJevApprovalPolicy("openai/gpt-5-mini", "Show me Notebook in Strata");
  expect(policy("search_strata_pages", { query: "Notebook" }, true)).toBeNull();
  expect(policy("read_strata_page", { pageId: "example" }, true)).toBeNull();
  expect(
    policy(
      "replace_strata_section",
      { pageId: "example", revision: 2, section: "raw_text", content: "new" },
      true
    )
  ).not.toBeNull();
});

test("a tool-only write confirms only a successful save", () => {
  const preview = (output: unknown) =>
    strataResultPreview([{ toolResults: [{ toolName: "replace_strata_section", output }] }]);

  expect(preview({ ok: true, section: "refined_text" })).toBe("Saved Refined draft.");
  expect(preview({ ok: false, error: "conflict" })).toBe("");
  expect(preview({ section: "raw_text" })).toBe("");
});
