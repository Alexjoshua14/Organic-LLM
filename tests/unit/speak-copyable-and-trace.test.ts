import { describe, expect, test } from "bun:test";

import {
  compileSpeakRealtimeTools,
  isToolAllowedForModalities,
  RenderGenUiSchema,
  ShowCopyableTextSchema,
} from "@/lib/llm/compile-speak-tools";
import { GEN_UI_BLOCK_TYPES } from "@/lib/schemas/gen-ui";
import { DEFAULT_SPEAK_MODALITIES } from "@/lib/schemas/speak-modalities";
import {
  formatArgIssues,
  formatSpeakSessionTools,
  formatSpeakToolTrace,
} from "@/lib/speak/tool-trace";
import { applyVoiceEffect, EMPTY_VOICE_VISUAL_STATE } from "@/lib/speak/voice-visual-state";
import {
  genUiToolInstructionFor,
  SPEAK_GEN_UI_TOOL_INSTRUCTIONS,
  SPEAK_GEN_UI_TYPES,
} from "@/lib/system-prompt/gen-ui";
import { buildSpeakRealtimeInstructions } from "@/lib/system-prompt/speak-realtime";

describe("show_copyable_text", () => {
  test("is offered by default, with the text channel, and not without it", () => {
    const names = (m: typeof DEFAULT_SPEAK_MODALITIES) =>
      compileSpeakRealtimeTools(m).map((tool) => tool.name);

    expect(names(DEFAULT_SPEAK_MODALITIES)).toContain("show_copyable_text");
    expect(names({ text: false, genUi: true, web: true })).not.toContain("show_copyable_text");
    expect(isToolAllowedForModalities("show_copyable_text", DEFAULT_SPEAK_MODALITIES)).toBe(true);
  });

  test("instructions send copy requests to the card, not the caption", () => {
    const text = buildSpeakRealtimeInstructions(DEFAULT_SPEAK_MODALITIES);

    expect(text).toContain("show_copyable_text");
    expect(text).toMatch(/update_display_text:[^\n]*Never for text to copy/);
  });

  test("rejects an empty text and an unsafe language label", () => {
    expect(ShowCopyableTextSchema.safeParse({ text: "" }).success).toBe(false);
    expect(ShowCopyableTextSchema.safeParse({ text: "x", language: "a b<" }).success).toBe(false);
    expect(ShowCopyableTextSchema.safeParse({ text: "ls -la", language: "bash" }).success).toBe(
      true
    );
  });

  test("a copy card is kept, newest last, and capped", () => {
    let state = EMPTY_VOICE_VISUAL_STATE;

    for (let i = 0; i < 15; i++) {
      state = applyVoiceEffect(state, { type: "copyable_text", instanceId: `c${i}`, text: `t${i}` });
    }

    expect(state.copyables).toHaveLength(12);
    expect(state.copyables.at(-1)).toEqual({ instanceId: "c14", text: "t14" });
  });
});

describe("Speak gen-UI catalog", () => {
  test("every offered type is a real block with its shared How line", () => {
    for (const type of SPEAK_GEN_UI_TYPES) {
      expect(GEN_UI_BLOCK_TYPES).toContain(type);
      expect(genUiToolInstructionFor(type)).toContain("How:");
      expect(SPEAK_GEN_UI_TOOL_INSTRUCTIONS).toContain(`- ${type}:`);
    }
  });

  test("is in the instructions only when GenUI is on", () => {
    expect(buildSpeakRealtimeInstructions({ text: true, genUi: true, web: false })).toContain(
      SPEAK_GEN_UI_TOOL_INSTRUCTIONS
    );
    expect(buildSpeakRealtimeInstructions(DEFAULT_SPEAK_MODALITIES)).not.toContain(
      "Structured UI (render_gen_ui)"
    );
  });

  test("a malformed block reports the fields to fix", () => {
    const parsed = RenderGenUiSchema.safeParse({
      block: { type: "answer-card", version: 1, title: "Risks" },
    });

    expect(parsed.success).toBe(false);
    const issues = formatArgIssues(parsed.error!);

    expect(issues.some((line) => line.startsWith("block.tldr"))).toBe(true);
    expect(issues.some((line) => line.startsWith("block.keyPoints"))).toBe(true);
  });
});

describe("formatSpeakToolTrace", () => {
  test("a success names the tool and its time", () => {
    expect(formatSpeakToolTrace({ name: "show_copyable_text", ok: true, ms: 84.6 })).toBe(
      "Tool show_copyable_text · done · 85 ms"
    );
  });

  test("a failure says why, preferring the rejected fields", () => {
    const line = formatSpeakToolTrace({
      name: "render_gen_ui",
      ok: false,
      ms: 120,
      error: "Invalid tool arguments",
      issues: ["block.tldr: Required", "block.keyPoints: Required", "a: x", "b: y"],
    });

    expect(line).toBe(
      "Tool render_gen_ui · failed · 120 ms — block.tldr: Required; block.keyPoints: Required; a: x (+1 more)"
    );
    expect(
      formatSpeakToolTrace({ name: "render_gen_ui", ok: false, ms: 5, error: "Tool not enabled" })
    ).toContain("Tool not enabled");
  });

  test("background nanobots stay out of the transcript unless they fail", () => {
    expect(formatSpeakToolTrace({ name: "summarize_thread", ok: true, ms: 3 })).toBeNull();
    expect(formatSpeakToolTrace({ name: "summarize_thread", ok: false, ms: 3 })).not.toBeNull();
  });
});

describe("formatSpeakSessionTools", () => {
  test("lists the tools that matter and the channels that are off", () => {
    expect(
      formatSpeakSessionTools({
        toolNames: ["read_ergon", "update_display_text", "show_copyable_text", "summarize_thread"],
        modalities: { text: true, genUi: false, web: false },
      })
    ).toBe("Tools: read_ergon, update_display_text, show_copyable_text · off: GenUI, web preview");
  });

  test("memory recall stays silent when it works", () => {
    expect(formatSpeakToolTrace({ name: "search_memories", ok: true, ms: 40 })).toBeNull();
  });
});
