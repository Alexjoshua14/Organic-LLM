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

  test("answers clock questions directly without sending the Stage on a lookup", () => {
    expect(text).toContain("directly from [Time] context");
    expect(text).toContain("Never invent a gap or what happened while disconnected");
  });

  test("narrates voice results at the shared length instead of gisting them", () => {
    expect(text).not.toContain("Answer in one short sentence, then stop");
    expect(text).not.toContain("Speech carries the conversation, not the document");
    expect(text).toContain("After stage_turn returns, always speak. A Stage change never replaces the answer.");
    expect(text).toContain("retell the substance from answer, stageDetail and reply");
    expect(text).toContain("Anything else: a sentence or two, from answer when present, else reply.");
    expect(text).toContain("never a fact, result, offer or next step the result does not contain");
    // A gist remains only for typed turns, which the user is already reading.
    expect(text.match(/gist/g)).toHaveLength(1);
    expect(text).toContain("speak a one- or two-sentence gist now");
  });

  test("acknowledges before the slow tool, in the same response as the call", () => {
    expect(text).toContain("Before calling it, say a few words that acknowledge the ask");
    expect(text).toContain(
      "Call stage_turn in that same response; never end your turn on the acknowledgment alone."
    );
    expect(text).toContain("Never predict the result.");
  });

  test("speaks this request's design status once, without claiming pieces are there", () => {
    expect(text).toContain("say once that it's coming up on the Stage; never say it's already there");
    expect(text).toContain("failed: say the Stage couldn't draw it, and still speak the substance");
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
