import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as ai from "ai";

import * as exa from "@/lib/exa/sources";
import * as sanitize from "@/lib/html/sanitize";
import * as authority from "@/lib/memory/lifecycle/authority";
import * as derivatives from "@/lib/memory/lifecycle/derivatives";
import { MemoryConflict } from "@/lib/memory/lifecycle/state";
import * as operations from "@/lib/memory/operations";
import * as budgets from "@/lib/plans/llm-budget-hooks";
import {
  eligibleRabbitHoleRoutes,
  generationMemoryAccess,
  rabbitHolePromptHistory,
  stampRabbitHoleArticle,
} from "@/lib/rabbit-holes/memory-access";
import { buildRabbitHoleMemoryContextBlock } from "@/lib/rabbit-holes/memory-context-builder";
import * as ranking from "@/lib/rabbit-holes/rerank-document-chunks";
import type { RabbitHoleSession } from "@/lib/schemas/rabbitHoleSchemas";

// The suite preloads an inert worker. Load the real orchestration, keeping every
// external dependency offline and restoring spies so this suite can run in a batch.
const workerModule = "@/lib/rabbit-holes/runOneGenerationStep?memory-lifecycle";
const { runOneGenerationStep } = (await import(
  workerModule
)) as typeof import("@/lib/rabbit-holes/runOneGenerationStep");

const ownerId = "synthetic-artist";
const fence = { enabled: true, generation: 3, sequence: 7 };
const memory = { ownerId, fence };
const createdAt = "2032-07-02T00:00:00.000Z";
const question = "How do lunar eclipses work?";
const draft = {
  id: "draft",
  createdAt,
  userQuestion: question,
  rawPrompt: question,
  keyTakeaways: [],
  branchSuggestions: [],
  sources: [
    {
      id: "stale",
      status: "none" as const,
      title: "obsolete draft source",
      url: "https://example.test/stale",
    },
  ],
  summary: "obsolete draft summary",
  refinedQuestion: "obsolete refinement",
  _memoryContext: "obsolete memory",
  _graphContext: "obsolete graph",
  _sourcesContext: "obsolete source",
  _sourcesInstruction: "obsolete instruction",
};
const session: RabbitHoleSession = {
  sessionId: "synthetic-session",
  rootNodeId: "draft",
  rootQuestion: "obsolete root",
  nodesById: { draft },
  activeNodeId: "draft",
  createdAt,
  path: [{ nodeId: "draft", label: "obsolete copy", parentNodeId: null }],
};
const history: RabbitHoleSession = {
  ...session,
  rootNodeId: "root",
  nodesById: {
    draft,
    root: {
      id: "root",
      createdAt,
      rawPrompt: "First question",
      userQuestion: "Astronomy",
      title: "Current research",
      summary: "Historic observation",
      articleHtml: "<p>Library article</p>",
      keyTakeaways: ["First", "Second", "Third"],
      branchSuggestions: [],
    },
  },
  path: [
    { nodeId: "root", label: "obsolete label", parentNodeId: null },
    { nodeId: "draft", label: "obsolete copy", parentNodeId: "root" },
  ],
};

type Dispatch = {
  prompt: string;
  instructions: string;
  maxRetries?: number;
  prepareStep?: () => Promise<unknown>;
};
const sent: Array<Pick<Dispatch, "prompt" | "maxRetries"> & { stage: string }> = [];
const stamps = new Map<string, string>();
const searches: string[] = [];
const spies: Array<{ mockRestore(): void }> = [];
let generation = fence.generation;
let revoke = "";
let networkAttempts = 0;

function revokeOn(stage: string) {
  if (stage === revoke) generation++;
}

function hooks() {
  return {
    prepareStep: async () => {
      revokeOn("budget");

      return {};
    },
    onStepFinish: async () => {},
  };
}

beforeEach(() => {
  stamps.clear();
  sent.length = 0;
  searches.length = 0;
  generation = fence.generation;
  revoke = "";
  networkAttempts = 0;
  spies.push(
    spyOn(globalThis, "fetch").mockImplementation((async () => {
      networkAttempts++;
      throw new Error("Offline test attempted network access");
    }) as unknown as typeof fetch),
    spyOn(authority, "memoryStillCurrent").mockImplementation(
      async (owner, snapshot) => owner === ownerId && snapshot?.generation === generation
    ),
    spyOn(derivatives, "stampDerivative").mockImplementation(
      async (owner, key, value, snapshot) => {
        if (owner !== ownerId || snapshot.generation !== generation) return false;
        stamps.set(key, derivatives.fingerprint(owner, key, value));

        return true;
      }
    ),
    spyOn(budgets, "createLlmBudgetHooks").mockImplementation(hooks),
    spyOn(budgets, "createOwnerLlmBudgetHooks").mockImplementation(async ({ operation }) => {
      if (operation === "llm/rabbit-hole/generation") revokeOn("article budget");

      return hooks();
    }),
    spyOn(operations, "searchMemoriesForUser").mockImplementation(async (owner, query) => {
      searches.push(owner + "/" + query);
      revokeOn("search");

      return {
        error: null,
        data: {
          results: [
            {
              id: "corrected",
              memory: "Prefers simple diagrams.",
              score: 0.9,
              metadata: {
                speaker: "user",
                source: "correction",
                provenance: "explicit",
                scope: "astronomy",
              },
            },
          ],
        },
      };
    }),
    spyOn(ai, "generateText").mockImplementation((async ({
      prompt,
      instructions,
      maxRetries,
      prepareStep,
    }: Dispatch) => {
      await prepareStep?.();
      const stage = instructions.includes("compress user memory")
        ? "synthesis"
        : instructions.includes("dense reference")
          ? "summary"
          : "refine";

      sent.push({ stage, prompt, maxRetries });
      revokeOn(stage);

      return {
        text:
          stage === "synthesis"
            ? "Use a diagram about the moon."
            : stage === "summary"
              ? "New summary"
              : question,
      };
    }) as never),
    spyOn(ai, "generateObject").mockImplementation((async ({
      prompt,
      maxRetries,
    }: Dispatch & { output?: string }) => {
      const branch = prompt.startsWith("Generate interesting branch");
      const stage = branch ? "branch" : "article";

      sent.push({ stage, prompt, maxRetries });
      revokeOn(stage);

      return {
        object: branch
          ? [{ id: "a", label: "Sunlight", shortDescription: "Scattering" }]
          : {
              title: "Eclipse science",
              articleHtml: "<p>An eclipse.</p>",
              keyTakeaways: ["First", "Next", "Last"],
            },
      };
    }) as never),
    spyOn(sanitize, "sanitizeRabbitHoleArticleHtml").mockImplementation(async (html) => html),
    spyOn(exa, "fetchExternalSources").mockImplementation(async (query) => {
      sent.push({ stage: "sources", prompt: query });

      return {
        exaSources: [],
        exaError: null,
        sourcesContext: "An independent paper",
        sourcesInstruction: "",
      };
    }),
    spyOn(ranking, "rerankDocuments").mockImplementation(async (options) => {
      revokeOn("rerank");

      return ranking.rerankDocumentsLexical(options);
    })
  );
});

afterEach(() => {
  for (const spy of spies.splice(0)) spy.mockRestore();
  expect(networkAttempts).toBe(0);
});

describe("Rabbit Hole generation consent", () => {
  test("an unbound retry, turn-off or wrong owner cannot acquire fresh permission", async () => {
    const permit = async () => fence;

    expect(await generationMemoryAccess(ownerId, undefined, permit)).toBeNull();
    expect(
      await generationMemoryAccess(ownerId, { ownerId, memoryGeneration: null }, permit)
    ).toBeNull();
    for (const request of [
      { ownerId: "someone-else", memoryGeneration: 3 },
      { ownerId, memoryGeneration: 2 },
    ]) {
      await expect(generationMemoryAccess(ownerId, request, permit)).rejects.toThrow(
        MemoryConflict
      );
    }
    const requested = { ownerId, memoryGeneration: 3 };

    await expect(generationMemoryAccess(ownerId, requested, async () => null)).rejects.toThrow(
      MemoryConflict
    );
    expect(await generationMemoryAccess(ownerId, requested, permit)).toEqual(memory);
  });

  test("Memory-off keeps the new question and independent sources while excluding inherited personalizations", async () => {
    const result = await runOneGenerationStep(history, "draft", "article", {
      ownerId,
      memory: null,
    });

    expect(result.error).toBeNull();
    expect(searches).toEqual([]);
    expect(sent.map((row) => row.stage)).toEqual(["sources", "article", "summary"]);
    const prompts = JSON.stringify(sent);

    expect(prompts).toContain(question);
    expect(prompts).toContain("An independent paper");
    expect(prompts).not.toContain("obsolete");
    expect(prompts).not.toContain("Historic observation");
    expect(prompts).not.toContain("Current research");
    expect(result.data?.nodesById.root).toEqual(history.nodesById.root);
    expect(result.data?.nodesById.draft?.summary).toBe("New summary");
    expect(stamps.size).toBe(0);
  });

  test("synthesizes once at article dispatch and never checkpoints a personalization block", async () => {
    const first = await runOneGenerationStep(session, "draft", "sources", { ownerId, memory });

    expect(first.error).toBeNull();
    expect(searches).toEqual([]);
    expect(JSON.stringify(first.data)).not.toContain("_memoryContext");
    const article = await runOneGenerationStep(first.data!, "draft", "article", {
      ownerId,
      memory,
    });

    expect(article.error).toBeNull();
    expect(searches).toEqual([ownerId + "/" + question]);
    expect(sent.map((row) => row.stage)).toEqual([
      "refine",
      "sources",
      "synthesis",
      "article",
      "summary",
    ]);
    expect(sent.find((row) => row.stage === "synthesis")?.prompt).toContain("user correction");
    expect(sent.find((row) => row.stage === "synthesis")?.prompt).toContain('scope="astronomy"');
    expect(sent.find((row) => row.stage === "article")?.prompt).toContain("Use a diagram");
    expect(sent.filter((row) => row.stage !== "sources").every((row) => row.maxRetries === 0)).toBe(
      true
    );
    expect(JSON.stringify(article.data)).not.toContain("Use a diagram");
    expect(JSON.stringify(article.data)).not.toContain("Prefers simple diagrams");
    expect(stamps.size).toBe(2);
    const current = {
      sessionId: session.sessionId,
      rootQuestion: "Eclipse science",
      rootTitle: "Eclipse science",
      summary: "First • Next",
    };
    const routes = [
      current,
      { ...current, summary: "obsolete personalization" },
      { ...current, rootQuestion: "obsolete generated headline" },
      { ...current, rootTitle: "obsolete label" },
    ];
    let batches = 0;
    const read = async () => {
      batches++;
      return stamps;
    };

    expect(await eligibleRabbitHoleRoutes(memory, routes, read)).toEqual([current]);
    expect(await eligibleRabbitHoleRoutes(null, routes, read)).toEqual([]);
    expect(batches).toBe(1);
  });

  test("a correction between checkpoints cancels the captured job without an additional search", async () => {
    const first = await runOneGenerationStep(session, "draft", "sources", { ownerId, memory });

    generation++;
    const article = await runOneGenerationStep(first.data!, "draft", "article", {
      ownerId,
      memory,
    });
    expect(article.data).toBeNull();
    expect(searches).toEqual([]);
    expect(sent.map((row) => row.stage)).toEqual(["refine", "sources"]);
  });

  for (const [stage, expected] of [
    ["search", []],
    ["budget", []],
    ["synthesis", ["synthesis"]],
  ] as const) {
    test(
      "revocation during " + stage + " prevents the synthesized block from escaping",
      async () => {
        revoke = stage;
        await expect(
          buildRabbitHoleMemoryContextBlock({ memory, topicQuery: question })
        ).rejects.toThrow(MemoryConflict);
        expect(sent.map((row) => row.stage)).toEqual([...expected]);
      }
    );
  }

  for (const stage of ["article budget", "article", "summary"]) {
    test(
      "revocation during " + stage + " cannot publish or stamp an outdated article",
      async () => {
        revoke = stage;
        const result = await runOneGenerationStep(session, "draft", "article", { ownerId, memory });

        expect(result.data).toBeNull();
        expect(stamps.size).toBe(0);
        expect(sent.at(-1)?.stage).toBe(stage === "article budget" ? "synthesis" : stage);
      }
    );
  }

  test("a stale branch job cannot reuse an article for fresh suggestions", async () => {
    revoke = "branch";
    const result = await runOneGenerationStep(history, "root", "branch_suggestions", {
      ownerId,
      memory,
    });

    expect(result.data).toBeNull();
    expect(sent[0]?.maxRetries).toBe(0);
  });

  test("graph reuse requires a current fingerprint and reconstructs root and path labels", async () => {
    const prompt = () => rabbitHolePromptHistory(history, "draft", memory, async () => stamps);

    expect((await prompt()).nodesById).toEqual({});
    await stampRabbitHoleArticle(memory, history.sessionId, history.nodesById.root!);

    const eligible = await prompt();

    expect(eligible.nodesById.root?.summary).toBe("Historic observation");
    expect(eligible.rootQuestion).toBe("Current research");
    expect(eligible.path.map((s) => s.label)).toEqual(["Current research", ""]);
    for (const field of ["summary", "title", "articleHtml", "userQuestion"]) {
      const changed = structuredClone(history);

      Object.assign(changed.nodesById.root!, { [field]: "stale copy" });
      const view = await rabbitHolePromptHistory(changed, "draft", memory, async () => stamps);

      expect(view.nodesById).toEqual({});
      expect(view.rootQuestion).toBe("");
    }
    expect(history.rootQuestion).toBe("obsolete root");
    generation++;
    await expect(prompt()).rejects.toThrow(MemoryConflict);
  });

  test("a change while reranking cannot forward an old graph into the article", async () => {
    generation = 0;
    revoke = "rerank";
    const result = await runOneGenerationStep(history, "draft", "article", {
      ownerId,
      memory: { ownerId, fence: { ...fence, generation } },
    });

    expect(result.data).toBeNull();
    expect(searches).toEqual([]);
    expect(sent.map((row) => row.stage)).toEqual(["sources"]);
  });
});
