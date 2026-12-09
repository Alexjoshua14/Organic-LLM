import { describe, expect, test } from "bun:test";

import { compileSpeakRealtimeTools } from "@/lib/llm/compile-speak-tools";
import { buildJevVoiceInstructions, JEV_VOICE_ADDENDUM } from "@/lib/system-prompt/jev-voice";
import { VOICE_CONVERSATION_STYLE } from "@/lib/system-prompt/speak-voice-shared";

describe("buildJevVoiceInstructions", () => {
  const text = buildJevVoiceInstructions();

  test("layers Speak's shared style and screen awareness under the Jev addendum", () => {
    expect(text).toContain(VOICE_CONVERSATION_STYLE);
    expect(text).toContain("Screen awareness:");
    expect(text).toContain(JEV_VOICE_ADDENDUM);
    expect(text.indexOf(VOICE_CONVERSATION_STYLE)).toBeLessThan(text.indexOf(JEV_VOICE_ADDENDUM));
  });

  test("lists only stage_turn as a tool", () => {
    expect(text).toContain("stage_turn");
    for (const name of [
      "update_display_text",
      "render_gen_ui",
      "refresh_component",
      "upsert_ui_state",
      "show_web_preview",
      "update_thread_title",
      "summarize_thread",
      "search_memories",
      "read_ergon",
    ]) {
      expect(text).not.toContain(name);
    }
  });

  test("gists long replies instead of speaking them faithfully in full", () => {
    expect(text).toContain("one- or two-sentence gist");
    expect(text).not.toContain("faithfully");
  });

  test("is static so the session route can append Stage and persona after a stable prefix", () => {
    expect(buildJevVoiceInstructions()).toBe(text);
  });
});

describe("Jev Stage voice tools", () => {
  const voiceOnly = { text: false, genUi: false, web: false };

  test("compile stage_turn alone, described by the fields the voice narrates from", () => {
    const tools = compileSpeakRealtimeTools(voiceOnly, { stage: true, jevStage: true });

    expect(tools.map(({ name }) => name)).toEqual(["stage_turn"]);
    for (const field of ["reply", "answer", "stageDetail", "designStatus", "specialists"]) {
      expect(tools[0]?.description).toContain(field);
    }
  });

  test("leave classic Stage's tools and descriptions alone", () => {
    const classic = compileSpeakRealtimeTools(voiceOnly, { stage: true });

    expect(classic.map(({ name }) => name)).toEqual(["stage_turn", "read_stage"]);
    expect(classic[0]?.description).toBe(
      "Send the user's request to the central Stage agent. It persists the exchange and asks the designer to create or update canvas widgets when useful. Returns the reply and design status."
    );
  });
});
