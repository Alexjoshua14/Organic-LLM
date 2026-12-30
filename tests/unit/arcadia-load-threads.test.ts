import type { UIMessage } from "ai";

import { describe, expect, test } from "bun:test";

import { LOAD_THREADS, THREAD_IDS, loadThreadMessages } from "../fixtures/arcadia-load-threads";

function text(message: UIMessage) {
  return message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");
}

describe("Arcadia benchmark threads", () => {
  test("covers empty, near-page and large histories without rounding up partial turns", () => {
    expect(THREAD_IDS.map((id) => LOAD_THREADS[id].count)).toEqual(
      expect.arrayContaining([0, 1, 2, 9, 10, 11, 50, 222, 1_400])
    );
    for (const id of THREAD_IDS) {
      const messages = loadThreadMessages(id);

      expect(messages).toHaveLength(LOAD_THREADS[id].count);
      expect(new Set(messages.map(({ id }) => id)).size).toBe(messages.length);
      expect(messages.every((message) => text(message).trim())).toBe(true);
    }
    for (const id of ["prompt", "nine", "eleven"] as const) {
      expect(loadThreadMessages(id).at(-1)?.role).toBe("user");
    }
    expect(loadThreadMessages("eleven").at(-10)?.role).toBe("assistant");
  });

  test("the 50-message variants change prompt cost across the whole history and the visible page", () => {
    const replies = loadThreadMessages("short").filter((m) => m.role === "assistant");

    for (const id of ["short", "long", "mixed"] as const) {
      const messages = loadThreadMessages(id);
      const sizes = messages.filter((m) => m.role === "user").map((m) => text(m).length);

      expect(messages).toHaveLength(50);
      expect(messages.filter((m) => m.role === "assistant")).toEqual(replies);
      expect(sizes).toHaveLength(25);
      if (id === "short") expect(Math.max(...sizes)).toBeLessThan(60);
      if (id === "long") expect(Math.min(...sizes)).toBeGreaterThan(2_000);
      if (id === "mixed") {
        for (let i = 0; i < sizes.length; i += 5) {
          const page = sizes.slice(i, i + 5);

          expect(Math.min(...page)).toBeLessThan(20);
          expect(Math.max(...page)).toBeGreaterThan(2_000);
          expect(page.some((size) => size > 60 && size < 500)).toBe(true);
        }
      }
    }
  });

  test("the tool case keeps saved activity and the system event on the first page", () => {
    const page = loadThreadMessages("tools").slice(-10);

    expect(page.filter((m) => m.role === "system")).toHaveLength(1);
    expect(page.flatMap((m) => m.parts.map((part) => part.type))).toContain("tool-search_memories");
    expect(
      page
        .at(-1)
        ?.parts.slice(0, 3)
        .map((p) => p.type)
    ).toEqual(["text", "tool-web_search", "text"]);
  });

  test("the last page also exercises rich replies, back-to-back prompts and large pastes", () => {
    const followups = loadThreadMessages("followups").slice(-10);
    const report = text(loadThreadMessages("report").at(-1)!);
    const mixed = loadThreadMessages("mixed").slice(-10).map(text).join("\n");

    expect(followups.filter((m) => m.role === "user")).toHaveLength(6);
    expect(report.length).toBeGreaterThan(8_000);
    expect(report).toContain("~~~js");
    expect(report).toContain("--- | ---");
    expect(mixed).toContain("🌈");
    expect(mixed).toContain("~~~csv");
    expect(
      loadThreadMessages("paste")
        .slice(-10)
        .some((m) => text(m).length > 45_000)
    ).toBe(true);
  });
});
