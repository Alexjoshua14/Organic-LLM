import { describe, expect, mock, test } from "bun:test";

import {
  createContextSources,
  parseContextRef,
  type ContextSourceLoaders,
} from "@/lib/llm/subagents/orchestrator/context-sources";

const OWNER = "owner-a";
const SESSION = "11111111-1111-4111-8111-111111111111";

/** Synthetic fixtures only. */
function loaders(ownerOfEverything: string) {
  const page = {
    id: "page-1",
    title: "Export notes",
    owner_id: ownerOfEverything,
    created_at: "2026-10-01",
    updated_at: "2026-10-02",
  };
  const section = (content: string) => ({ content, contentJson: null });
  const getSession = mock(async () => ({
    data: {
      sessionId: SESSION,
      rootQuestion: "How do exports stream?",
      nodesById: {
        n1: {
          id: "n1",
          userQuestion: "What is backpressure?",
          rawPrompt: "PRIVATE PROMPT",
          keyTakeaways: ["Slow readers pause the writer."],
          articleHtml: "<section><p>Full article body.</p></section>",
          sources: [],
        },
      },
    },
    error: null,
  }));
  const value = {
    searchMemories: async () => ({
      ok: true as const,
      results: [
        { id: "m1", memory: "Exports must stream.", score: 0.9 },
        { id: "m2", memory: "Unrelated.", score: 0.01 },
      ],
    }),
    listMemories: async () => ({
      ok: true as const,
      results: [{ id: "m1", memory: "Exports must stream." }],
    }),
    rabbitHoles: async () =>
      ({
        getSessionOwnerId: async () => ownerOfEverything,
        getSession,
        listSessions: async () => ({ data: [], error: null }),
        getNodeSearchRows: async () => ({ data: [], error: null }),
      }) as unknown as Awaited<ReturnType<ContextSourceLoaders["rabbitHoles"]>>,
    listStrataPages: async () => [page],
    getStrataPage: async () => ({
      page,
      sections: {
        raw_text: section("Raw notes."),
        refined_text: section(""),
        elaborated: section("Elaborated notes."),
        design_instructions: section("DESIGN DEFAULTS"),
        ai_instructions: section("AI DEFAULTS"),
      },
    }),
  } as unknown as ContextSourceLoaders;

  return { value, getSession };
}

describe("saved context sources", () => {
  test("reads the owner's memory, rabbit hole node and Strata page in full", async () => {
    const sources = createContextSources(OWNER, loaders(OWNER).value);

    expect(await sources.read("memory:m1")).toMatchObject({
      ok: true,
      document: { ref: "memory:m1", text: "Exports must stream." },
    });
    const node = await sources.read(`rabbithole:${SESSION}/n1`);
    const page = await sources.read("strata:page-1");

    expect(node.ok && node.document.text).toContain("Full article body.");
    expect(node.ok && node.document.text).not.toContain("PRIVATE PROMPT");
    expect(page.ok && page.document.text).toContain("Elaborated notes.");
    expect(page.ok && page.document.text).not.toContain("DEFAULTS");
  });

  test("another user's content reads exactly like a missing one", async () => {
    const theirs = loaders("owner-b");
    const sources = createContextSources(OWNER, theirs.value);

    for (const ref of [`rabbithole:${SESSION}`, "strata:page-1", "memory:m9"]) {
      expect(await sources.read(ref)).toEqual({
        ok: false,
        error: `Nothing of yours is saved at ${ref}.`,
      });
    }
    expect(theirs.getSession).not.toHaveBeenCalled();
    expect(await sources.search("strata", "export")).toEqual({ ok: true, hits: [] });
  });

  test("automatic memories respect the relevance floor", async () => {
    const found = await createContextSources(OWNER, loaders(OWNER).value).relevantMemories("x");

    expect(found).toMatchObject({
      ok: true,
      memories: [{ ref: "memory:m1" }],
      belowRelevance: 1,
    });
  });

  test("a loader that throws is a refusal, and unknown refs don't parse", async () => {
    const failing = createContextSources(OWNER, {
      ...loaders(OWNER).value,
      getStrataPage: async () => {
        throw new Error("decrypt failed");
      },
    });

    expect((await failing.read("strata:page-1")).ok).toBe(false);
    expect(parseContextRef("node:n1")).toBeNull();
    expect(parseContextRef("memory: ")).toBeNull();
  });
});
