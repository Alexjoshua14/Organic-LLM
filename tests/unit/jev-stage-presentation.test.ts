import { describe, expect, test } from "bun:test";

import {
  capAtSentence,
  designBriefFromReply,
  preferStagePresentation,
  spokenStageLead,
} from "@/lib/jev-stage/stage-presentation";

describe("jev-stage stage presentation", () => {
  test("keeps short replies in the spoken line", () => {
    const result = preferStagePresentation({
      message: "hi",
      reply: "Hello — glad you’re here.",
      designBrief: null,
    });

    expect(result.promoted).toBe(false);
    expect(result.designBrief).toBeNull();
    expect(result.reply).toBe("Hello — glad you’re here.");
  });

  test("promotes long replies onto a design brief with a short spoken lead", () => {
    const reply =
      "From what I have saved, you seem to be working on a project involving Organic and Aion. You’ve emphasized that people should choose when recurring conversations turn into projects. Your AI sources include ChatGPT, Notion, Claude, and your own judgment.";
    const result = preferStagePresentation({
      message: "What do you know about me?",
      reply,
      designBrief: null,
    });

    expect(result.promoted).toBe(true);
    expect(result.reply.length).toBeLessThan(reply.length);
    expect(result.reply).toMatch(/on Stage/i);
    expect(result.designBrief).toContain("What do you know about me?");
    expect(result.designBrief).toContain("Organic and Aion");
  });

  test("respects an existing design brief", () => {
    const result = preferStagePresentation({
      message: "Show me the plan",
      reply: "x".repeat(400),
      designBrief: "Already queued",
    });

    expect(result.promoted).toBe(false);
    expect(result.designBrief).toBe("Already queued");
    expect(result.reply).toBe("x".repeat(400));
  });

  test("a voice turn keeps the Organic line short even when it queued its own brief", () => {
    const reply = `The turn starts at the router. ${"It then streams a reply. ".repeat(20)}`;
    const result = preferStagePresentation({
      message: "Walk me through the turn",
      reply,
      designBrief: "Router, Respond, designer",
      voiceTurn: true,
    });

    expect(result.promoted).toBe(false);
    expect(result.designBrief).toBe("Router, Respond, designer");
    expect(result.reply).toBe("The turn starts at the router. I’ve put the rest on Stage.");
  });

  test("capAtSentence ends on a full sentence within the cap", () => {
    const text = `${"A full sentence here. ".repeat(10)}And a tail`;

    expect(capAtSentence("Short.", 100)).toBe("Short.");
    expect(capAtSentence(text, 100)).toMatch(/here\.$/);
    expect(capAtSentence(text, 100).length).toBeLessThanOrEqual(100);
    expect(capAtSentence("x".repeat(300), 100)).toHaveLength(100);
  });

  test("spokenStageLead and brief helpers stay bounded", () => {
    expect(spokenStageLead("One fact. Two facts. Three.")).toMatch(/^One fact\./);
    expect(designBriefFromReply("q", "a".repeat(5000)).length).toBeLessThan(2500);
  });
});
