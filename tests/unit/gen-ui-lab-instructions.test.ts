import { describe, expect, test } from "bun:test";

import { GEN_UI_BLOCK_TYPES } from "@/lib/schemas/gen-ui/shared";
import {
  extractGenUiToolInstruction,
  instructionDocForArchetype,
  modelInstructionDocForBlock,
  modelInstructionMarkdownForBlock,
  splitInstruction,
} from "@/lib/sandbox/gen-ui-lab-instructions";

describe("Gen UI Lab model instructions", () => {
  test("every block type gets a structured doc with collapsible sections", () => {
    for (const type of GEN_UI_BLOCK_TYPES) {
      const doc = modelInstructionDocForBlock(type);

      expect(doc.typeId).toBe(type);
      expect(doc.eyebrow).toContain("Model instructions");
      expect(doc.sections.length).toBeGreaterThanOrEqual(2);
      // "When to use" leads, open, for every type.
      expect(doc.sections[0]).toMatchObject({ id: "when", defaultOpen: true });
      expect(doc.sections[0]!.body).toContain("**Use when:**");
      expect(doc.sections.some((s) => s.id === "shared")).toBe(true);
    }
  });

  test("every render_gen_ui type in the prompt says what it is not for", () => {
    for (const type of GEN_UI_BLOCK_TYPES) {
      if (type === "research-report" || type === "strata-page" || type === "strata-section") continue;
      const parts = splitInstruction(extractGenUiToolInstruction(type) ?? "");

      expect(parts.notFor, type).toBeTruthy();
      expect(parts.example, type).toBeTruthy();
    }
  });

  test("splits an instruction into when, not for, example and how", () => {
    expect(
      splitInstruction("Use it for X.\n  Not for: Y.\n  Example: \"Z\"\n  How: fill A.\n  More on A.")
    ).toEqual({ use: "Use it for X.", notFor: "Y.", example: '"Z"', how: "fill A.\nMore on A." });
  });

  test("markdown form still includes the type id", () => {
    for (const type of GEN_UI_BLOCK_TYPES) {
      const md = modelInstructionMarkdownForBlock(type);

      expect(md).toContain(`\`${type}\``);
      expect(md).toContain("## When to use");
    }
  });

  test("extracts Arcadia tip for measure and hyp-graph", () => {
    expect(extractGenUiToolInstruction("measure")).toContain("shared numeric scale");
    expect(extractGenUiToolInstruction("hyp-graph")).toContain("causes or evidence");
    expect(extractGenUiToolInstruction("preview-blob")).toContain("previewURL");
  });

  test("Strata pieces use verified tools instead of the general generation prompt", () => {
    expect(extractGenUiToolInstruction("strata-page")).toBeNull();
    expect(modelInstructionDocForBlock("strata-page").sections[0]!.body).toContain("Strata tool");
    expect(extractGenUiToolInstruction("strata-section")).toBeNull();
    expect(modelInstructionMarkdownForBlock("strata-section")).toContain("showOnStage");
  });

  test("research-report falls back without a dedicated tip", () => {
    expect(extractGenUiToolInstruction("research-report")).toBeNull();
    expect(modelInstructionDocForBlock("research-report").sections[0]!.body).toContain(
      "research_publish"
    );
    expect(instructionDocForArchetype("composition")?.sections[0]!.body).toContain("**Not for:**");
    expect(instructionDocForArchetype("mermaid-diagram")?.sections[0]!.body).toContain(
      "**Not for:**"
    );
  });

  test("instructionDocForArchetype covers diagram and blocks", () => {
    expect(instructionDocForArchetype("mermaid-diagram")?.title).toBe("Diagram");
    expect(instructionDocForArchetype("measure")?.title).toBe("Measure");
    expect(instructionDocForArchetype("not-a-type")).toBeNull();
  });
});
