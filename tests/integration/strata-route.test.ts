import * as ai from "ai";
import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import * as budgetGate from "@/lib/api/plan-budget-gate";
import { mockModulePreservingReal } from "../helpers/module-mock";
import { mockAllowedAuthenticatedBudget } from "../helpers/llm-budget";

let restoreHooks: () => void;
afterEach(() => restoreHooks());

const mockPlanGate = mock(async (): Promise<Response | null> => null);
const restoreBudget = mockModulePreservingReal("@/lib/api/plan-budget-gate", budgetGate, {
  requirePlanBudget: mockPlanGate,
});
afterAll(restoreBudget);

const mockAuth = mock(async () => ({ userId: "user_123" }));
const mockGetSupabaseUserId = mock(async () => ({ data: "sb-user", error: null }));
const mockGetStrataPageById = mock(async () => ({
  page: {
    id: "550e8400-e29b-41d4-a716-446655440000",
    title: "My Strata",
    owner_id: "sb-user",
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  },
  sections: {
    raw_text: { key: "raw_text", content: "raw", contentJson: null },
    refined_text: { key: "refined_text", content: "", contentJson: null },
    elaborated: { key: "elaborated", content: "", contentJson: null },
    design_instructions: { key: "design_instructions", content: "design", contentJson: null },
    ai_instructions: { key: "ai_instructions", content: "ai", contentJson: null },
  },
}));
const mockGenerate = mock(
  async (_input: {
    prompt: string;
    instructions: string;
    output: { responseFormat: Promise<{ schema: { properties: Record<string, unknown> } }> };
    onStepEnd: unknown;
    providerOptions: unknown;
  }) => ({
    output: {
      refinedTitle: "Refined test heading",
      refinedText: "refined",
      elaborated: "elaborated",
    },
  })
);
mock.module("@clerk/nextjs/server", () => ({
  auth: mockAuth,
}));

mock.module("server-only", () => ({}));

mock.module("@/data/supabase/strata", () => ({
  getStrataPageById: mockGetStrataPageById,
}));

mock.module("@/data/supabase/profiles", () => ({
  getSupabaseUserId: mockGetSupabaseUserId,
}));

const restoreAi = mockModulePreservingReal("ai", ai, {
  generateText: mockGenerate as unknown as typeof ai.generateText,
});
afterAll(restoreAi);

import { POST } from "@/app/api/prototypes/strata/route";

describe("POST /api/prototypes/strata", () => {
  beforeEach(() => {
    restoreHooks = mockAllowedAuthenticatedBudget();
    mockPlanGate.mockClear();
    mockAuth.mockClear();
    mockGetStrataPageById.mockClear();
    mockGenerate.mockClear();
    mockGetSupabaseUserId.mockClear();
  });

  test("an exhausted allowance stops generation before any model call", async () => {
    mockPlanGate.mockResolvedValueOnce(
      Response.json({ error: "Plan limit", code: "plan_limit" }, { status: 429 })
    );
    const response = await POST(
      new Request("http://localhost/api/prototypes/strata", {
        method: "POST",
        body: JSON.stringify({ mode: "create", pageId: "550e8400-e29b-41d4-a716-446655440000" }),
      })
    );
    expect(response.status).toBe(429);
    expect(mockGenerate).not.toHaveBeenCalled();
  });

  test("returns 401 when unauthorized", async () => {
    mockAuth.mockResolvedValueOnce({ userId: null });

    const req = new Request("http://localhost/api/prototypes/strata", {
      method: "POST",
      body: JSON.stringify({
        pageId: "550e8400-e29b-41d4-a716-446655440000",
        mode: "create",
      }),
    });
    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(401);
    expect(body.error).toBe("Unauthorized");
    expect(mockGetSupabaseUserId).not.toHaveBeenCalled();
    expect(mockGetStrataPageById).not.toHaveBeenCalled();
  });

  test("returns 400 for invalid payload", async () => {
    const req = new Request("http://localhost/api/prototypes/strata", {
      method: "POST",
      body: JSON.stringify({ pageId: "not-a-uuid", mode: "create" }),
    });
    const res = await POST(req);

    expect(res.status).toBe(400);
    expect(mockGetStrataPageById).not.toHaveBeenCalled();
  });

  test("returns 404 when page does not exist", async () => {
    mockGetStrataPageById.mockResolvedValueOnce(null);

    const req = new Request("http://localhost/api/prototypes/strata", {
      method: "POST",
      body: JSON.stringify({
        pageId: "550e8400-e29b-41d4-a716-446655440000",
        mode: "update",
      }),
    });
    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(404);
    expect(body.error).toContain("not found");
  });

  test("returns generated sections payload on success", async () => {
    const req = new Request("http://localhost/api/prototypes/strata", {
      method: "POST",
      body: JSON.stringify({
        pageId: "550e8400-e29b-41d4-a716-446655440000",
        mode: "create",
      }),
    });

    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockGenerate).toHaveBeenCalledTimes(1);
    const call = mockGenerate.mock.calls[0][0];
    expect(Object.keys((await call.output.responseFormat).schema.properties)).toEqual([
      "refinedTitle",
      "refinedText",
      "elaborated",
    ]);
    expect(call.onStepEnd).toBeFunction();
    expect(call.providerOptions).toEqual({
      gateway: { zeroDataRetention: true, user: "sb-user", tags: ["op:strata.create"] },
    });
    expect(call.instructions).not.toContain("search_memories");
    expect(body.refinedTitle).toBe("Refined test heading");
    expect(body.refinedText).toBe("refined");
    expect(body.elaborated).toBe("elaborated");
    expect(body.rawGenerationContext.lastGeneratedRawText).toBe("raw");
    expect(body.rawGenerationContext.lastGenerationMode).toBe("create");
  });

  test("supports local snapshot generation without pageId", async () => {
    const req = new Request("http://localhost/api/prototypes/strata", {
      method: "POST",
      body: JSON.stringify({
        mode: "create",
        sectionsSnapshot: {
          raw_text: "local raw text",
          refined_text: "",
          elaborated: "",
          design_instructions: "design",
          ai_instructions: "ai",
        },
      }),
    });

    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockGetStrataPageById).not.toHaveBeenCalled();
    expect(body.refinedText).toBe("refined");
    expect(mockGenerate.mock.calls[0][0].instructions).not.toContain("Condense the long sources");
  });

  test("a dense source gets a bounded draft in one pass and keeps its whole baseline", async () => {
    const raw = "潮汐".repeat(2_000) + " end marker";
    const response = await POST(
      new Request("http://localhost/api/prototypes/strata", {
        method: "POST",
        body: JSON.stringify({
          mode: "create",
          sectionsSnapshot: {
            raw_text: raw,
            refined_text: "",
            elaborated: "",
            design_instructions: "",
            ai_instructions: "",
          },
        }),
      })
    );

    expect(response.status).toBe(200);
    expect(mockGenerate).toHaveBeenCalledTimes(1);
    const call = mockGenerate.mock.calls[0][0];

    expect(call.instructions).toContain("Condense the long sources");
    expect(call.prompt).toContain("end marker");
    expect((await response.json()).rawGenerationContext.lastGeneratedRawText).toBe(raw);
  });

  test("injects diff context for update mode from DB generation metadata", async () => {
    mockGetStrataPageById.mockResolvedValueOnce({
      page: {
        id: "550e8400-e29b-41d4-a716-446655440000",
        title: "My Strata",
        owner_id: "sb-user",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
      sections: {
        raw_text: {
          key: "raw_text",
          content: "new line one\nline two",
          contentJson: {
            generationContext: {
              lastGeneratedRawText: "old line one\nline two",
              lastGeneratedAt: "2026-01-01T00:00:00.000Z",
              lastGenerationMode: "create",
            },
          },
        },
        refined_text: { key: "refined_text", content: "old refined", contentJson: null },
        elaborated: { key: "elaborated", content: "old elaborated", contentJson: null },
        design_instructions: { key: "design_instructions", content: "design", contentJson: null },
        ai_instructions: { key: "ai_instructions", content: "ai", contentJson: null },
      },
    });

    const req = new Request("http://localhost/api/prototypes/strata", {
      method: "POST",
      body: JSON.stringify({
        pageId: "550e8400-e29b-41d4-a716-446655440000",
        mode: "update",
      }),
    });

    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    const call = mockGenerate.mock.calls[0][0];
    expect(call.prompt).toContain("Line-level diff summary");
    expect(call.prompt).not.toContain("Previous generation raw text");
    expect(call.prompt).not.toContain("old elaborated");
    expect((await call.output.responseFormat).schema.properties).not.toHaveProperty("elaborated");
    expect(body.elaborated).toBe("old elaborated");
    expect(body.rawGenerationContext.lastGenerationMode).toBe("update");
    expect(body.rawGenerationContext.lastRawDiffSummary).toContain("Line-level diff summary");
  });

  test("supports local snapshot update with raw generation metadata", async () => {
    const req = new Request("http://localhost/api/prototypes/strata", {
      method: "POST",
      body: JSON.stringify({
        mode: "update",
        sectionsSnapshot: {
          raw_text: "current local raw",
          refined_text: "prior refined",
          elaborated: "prior elaborated",
          design_instructions: "design",
          ai_instructions: "ai",
        },
        rawGenerationMetadata: {
          generationContext: {
            lastGeneratedRawText: "previous local raw",
            lastGeneratedAt: "2026-01-01T00:00:00.000Z",
            lastGenerationMode: "create",
          },
        },
      }),
    });

    const res = await POST(req);
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(mockGetStrataPageById).not.toHaveBeenCalled();
    const call = mockGenerate.mock.calls[0][0];
    expect(call.prompt).toContain("previous local raw");
    expect(call.prompt).toContain("current local raw");
    expect(body.rawGenerationContext.lastGenerationMode).toBe("update");
  });

  test("explicit overwrite generates the synthesis too", async () => {
    const response = await POST(
      new Request("https://app.test", {
        method: "POST",
        body: JSON.stringify({
          mode: "update",
          overwriteElaborated: true,
          sectionsSnapshot: {
            raw_text: "a source",
            refined_text: "prior draft",
            elaborated: "old synthesis",
          },
        }),
      })
    );
    const call = mockGenerate.mock.calls[0][0];
    expect(call.prompt).toContain("old synthesis");
    expect((await call.output.responseFormat).schema.properties).toHaveProperty("elaborated");
    expect((await response.json()).elaborated).toBe("elaborated");
  });

  test("empty, unsafe-only and oversized inputs never spend", async () => {
    for (const raw_text of ["   ", "<script>test()</script>", "x".repeat(120_001)]) {
      const response = await POST(
        new Request("https://app.test", {
          method: "POST",
          body: JSON.stringify({
            mode: "create",
            sectionsSnapshot: { raw_text },
          }),
        })
      );
      expect(response.status).toBe(raw_text.length > 120_000 ? 413 : 400);
    }
    expect(mockGenerate).not.toHaveBeenCalled();
    expect(mockPlanGate).not.toHaveBeenCalled();
  });

  test("keeps provider diagnostics out of the client response", async () => {
    mockGenerate.mockRejectedValueOnce(new Error("private provider content"));
    const response = await POST(
      new Request("https://app.test", {
        method: "POST",
        body: JSON.stringify({
          mode: "create",
          sectionsSnapshot: { raw_text: "local notes" },
        }),
      })
    );
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("private provider content");
  });
});
