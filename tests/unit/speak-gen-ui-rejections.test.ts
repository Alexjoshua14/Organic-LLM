import { describe, expect, test } from "bun:test";

import {
  compileSpeakRealtimeTools,
  normalizeRenderGenUiArgs,
  RenderGenUiSchema,
} from "@/lib/llm/compile-speak-tools";
import { GenUIBlockSchema } from "@/lib/schemas/gen-ui";
import { genUiBlockSignature } from "@/lib/speak/gen-ui-signature";
import {
  buildSpeakToolTraceRecord,
  formatSpeakToolTraceLog,
  redactedShape,
} from "@/lib/speak/tool-trace";
import { SPEAK_GEN_UI_TYPES } from "@/lib/system-prompt/gen-ui";

/**
 * Synthetic payloads shaped like what the Realtime model sent when Speak's `render_gen_ui` was
 * refused: it only had `block: object` and prose guidance, so it guessed field shapes.
 */
const RECIPE = {
  type: "recipe-card",
  version: 1,
  title: "Lemon bars",
  ingredients: [
    { name: "lemons", quantity: "2" },
    { name: "flour", quantity: "1", unit: "cup" },
  ],
  steps: ["Mix the crust", "Bake 20 minutes"],
};

function renderTool() {
  const tool = compileSpeakRealtimeTools({ text: true, genUi: true, web: false }).find(
    (entry) => entry.name === "render_gen_ui"
  );

  if (!tool) throw new Error("render_gen_ui not compiled");

  return tool;
}

describe("render_gen_ui contract the voice model sees", () => {
  test("names every offered type with its exact fields, generated from the validator", () => {
    const { description, parameters } = renderTool();

    for (const type of SPEAK_GEN_UI_TYPES) {
      expect(description).toContain(genUiBlockSignature(type));
    }
    // The shapes the prose guidance left out or named wrong.
    expect(description).toContain("ingredients: {name: str");
    expect(description).toContain("groups: {category: str");
    expect(description).toContain("dependsOn?: str");

    const block = (parameters.properties as Record<string, Record<string, unknown>>).block!;
    const props = block.properties as Record<string, { enum?: string[]; const?: unknown }>;

    expect(props.type!.enum).toEqual([...SPEAK_GEN_UI_TYPES]);
    expect(props.version!.const).toBe(1);
    expect(block.required).toEqual(["type", "version"]);
  });

  test("stays small enough to send on every session", () => {
    expect(renderTool().description.length).toBeLessThan(3_000);
  });
});

describe("render_gen_ui rejections (before → after)", () => {
  test("recipe ingredients as plain strings are refused, and the signature says objects", () => {
    const guessed = { block: { ...RECIPE, ingredients: ["2 lemons", "1 cup flour"] } };

    expect(RenderGenUiSchema.safeParse(guessed).success).toBe(false);
    expect(genUiBlockSignature("recipe-card")).toContain("ingredients: {name: str");
    expect(RenderGenUiSchema.safeParse({ block: RECIPE }).success).toBe(true);
  });

  test("a block without version, or with version \"1\", is accepted", () => {
    const { version: _v, ...noVersion } = RECIPE;

    expect(RenderGenUiSchema.safeParse({ block: noVersion }).success).toBe(false);
    expect(
      RenderGenUiSchema.safeParse(normalizeRenderGenUiArgs({ block: noVersion })).success
    ).toBe(true);
    expect(
      RenderGenUiSchema.safeParse(normalizeRenderGenUiArgs({ block: { ...RECIPE, version: "1" } }))
        .success
    ).toBe(true);
  });

  test("a readable instanceId is dropped instead of refusing the block", () => {
    const args = { block: RECIPE, instanceId: "lemon-bars" };

    expect(RenderGenUiSchema.safeParse(args).success).toBe(false);
    const normalized = normalizeRenderGenUiArgs(args) as Record<string, unknown>;

    expect(normalized.instanceId).toBeUndefined();
    expect(RenderGenUiSchema.safeParse(normalized).success).toBe(true);

    const uuid = "6f1c1f7e-3c8a-4b8e-9a51-1e0f2a2b3c4d";

    expect((normalizeRenderGenUiArgs({ block: RECIPE, instanceId: uuid }) as Record<string, unknown>).instanceId).toBe(uuid);
  });

  test("a wrong version number is still refused: only the envelope is filled", () => {
    expect(
      RenderGenUiSchema.safeParse(normalizeRenderGenUiArgs({ block: { ...RECIPE, version: 2 } }))
        .success
    ).toBe(false);
  });

  test("every offered type's signature parses a block built from it", () => {
    expect(GenUIBlockSchema.safeParse(RECIPE).success).toBe(true);
    for (const type of SPEAK_GEN_UI_TYPES) {
      expect(genUiBlockSignature(type).startsWith(`${type}: {`)).toBe(true);
    }
  });
});

describe("rejection trace record", () => {
  const SECRET_TEXT = "Grandma Rosa's secret lemon bars";
  const argumentsJson = JSON.stringify({
    block: { type: "recipe-card", title: SECRET_TEXT, ingredients: ["zest of 3 lemons"] },
    instanceId: "rosa-bars",
  });

  test("records tool, surface, reasons, time and ids, but none of the content", () => {
    const record = buildSpeakToolTraceRecord({
      tool: "render_gen_ui",
      surface: "speak",
      traceId: "call_123",
      sessionHash: "abc123def456",
      argumentsJson,
      ok: false,
      ms: 41.6,
      error: "Invalid tool arguments",
      issues: ["block.ingredients.0: Invalid input: expected object, received string"],
      effects: [],
      now: new Date("2026-12-15T10:00:00Z"),
    });

    expect(record).toMatchObject({
      event: "speak_tool_rejected",
      at: "2026-12-15T10:00:00.000Z",
      traceId: "call_123",
      session: "abc123def456",
      surface: "speak",
      tool: "render_gen_ui",
      ok: false,
      ms: 42,
    });
    expect(record.input).toEqual({
      block: { type: "recipe-card", title: `str(${SECRET_TEXT.length})`, ingredients: ["str(16)"] },
      instanceId: "str(9)",
    });

    const logged = formatSpeakToolTraceLog(record);

    // The emitted line keeps the full outline, not a depth-limited `[Array]`.
    expect(logged.startsWith("speak_tool_rejected render_gen_ui {")).toBe(true);
    expect(logged).toContain('"ingredients":["str(16)"]');
    expect(logged).not.toContain("\n");
    expect(logged).not.toContain("Rosa");
    expect(logged).not.toContain("lemons");
    expect(logged).not.toContain("rosa-bars");
  });

  test("unparseable arguments are recorded as such", () => {
    const record = buildSpeakToolTraceRecord({
      tool: "render_gen_ui",
      surface: "unknown",
      traceId: "t",
      sessionHash: "s",
      argumentsJson: "{not json",
      ok: false,
      ms: 1,
      effects: [],
    });

    expect(record.input).toBe("unparseable");
  });

  test("long arrays keep one item's shape and a count", () => {
    expect(redactedShape({ steps: ["a", "bb", "ccc"] })).toEqual({ steps: ["str(1)", "…3 items"] });
  });
});
