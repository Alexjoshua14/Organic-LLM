import { describe, expect, test } from "bun:test";
import { asSchema } from "ai";

import { createRenderGenUiTool } from "@/lib/llm/gen-ui-tool";
import { FIXTURE_ANSWER_CARD, FIXTURE_DECISION_MATRIX } from "@/lib/schemas/gen-ui/fixtures";

describe("createRenderGenUiTool", () => {
  test.each([false, true])("publishes Gemini-compatible ranges with composition enabled = %s", async (allowComposition) => {
    const tool = createRenderGenUiTool({ allowComposition });
    const schema = await asSchema(tool.inputSchema).jsonSchema;
    const ranges: unknown[] = [];
    JSON.stringify(schema, (key, value: unknown) => {
      if (key === "range") ranges.push(value);
      return value;
    });

    expect(ranges.length).toBeGreaterThan(allowComposition ? 1 : 0);
    for (const range of ranges) {
      expect(range).toMatchObject({
        type: "array",
        items: { type: "number" },
        minItems: 2,
        maxItems: 2,
      });
    }
  });

  test("returns { block } shape", async () => {
    const t = createRenderGenUiTool();
    const result = await t.execute!(
      { block: FIXTURE_ANSWER_CARD },
      {
        toolCallId: "tc1",
        messages: [],
      }
    );
    expect(result).toEqual({ block: FIXTURE_ANSWER_CARD });
  });

  test("second call in same turn returns first block (max one per turn)", async () => {
    const t = createRenderGenUiTool();
    const first = await t.execute!(
      { block: FIXTURE_ANSWER_CARD },
      { toolCallId: "tc3", messages: [] }
    );
    const second = await t.execute!(
      { block: FIXTURE_DECISION_MATRIX },
      { toolCallId: "tc4", messages: [] }
    );
    expect(second).toEqual(first);
    expect(second.block.type).toBe("answer-card");
  });
});
