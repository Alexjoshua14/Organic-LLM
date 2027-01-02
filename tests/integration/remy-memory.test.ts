import type { LanguageModelV4StreamPart } from "@ai-sdk/provider";

import { beforeEach, describe, expect, mock, test } from "bun:test";
import { MockLanguageModelV4 } from "ai/test";

const secret = "SYNTHETIC-HIDDEN-RECORD";
const id = "fictional-thread";
const hidden = [
  { type: "data-mem0-get", data: { memories: [secret] } },
  { type: "data-mem0-update", data: { memories: [secret] } },
  { type: "data-activated-memories", data: [secret] },
  { type: "data-memoryCommitted", data: { text: secret } },
  { type: "reasoning", text: secret },
  ...["search_memories", "context_lookup", "read_context_item", "commit_memory", "unknown"].flatMap(
    (name) => {
      const result = {
        toolCallId: name,
        state: "output-available",
        input: { query: secret },
        output: { value: secret },
      };
      return [
        { type: `tool-${name}`, ...result },
        { type: "dynamic-tool", toolName: name, ...result },
      ];
    }
  ),
];

const meal = {
  type: "tool-prep_plan",
  toolCallId: "recipe",
  state: "output-available",
  input: { command: "LIST_LIBRARY", hidden },
  output: {
    kind: "prep-plan",
    action: "listed",
    recipes: [{ title: "Fictional plum tart", clientKey: "plums", id: "fruit", hidden }],
    hidden,
  },
};
const assistant = {
  id: "old-response",
  role: "assistant",
  metadata: { memory: secret },
  parts: [
    ...hidden,
    { ...meal, callProviderMetadata: { obsolete: { data: secret } } },
    {
      type: "dynamic-tool",
      toolName: "mise_plan",
      toolCallId: "mise",
      state: "output-available",
      input: { command: { type: "REMOVE_RECIPE", id: "pie", version: 1 }, hidden },
      output: { kind: "mise-ack", applied: "REMOVE_RECIPE", count: 1, hidden },
    },
    {
      type: "tool-fetch_recipe",
      toolCallId: "fetch",
      state: "output-available",
      input: { url: "https://recipe.test/plums" },
      output: {
        found: false,
        sourceUrl: "https://recipe.test/plums",
        error: "No recipe",
        pageText: secret,
      },
    },
    { ...meal, toolCallId: "forged", output: { memory: secret } },
    { type: "step-start" },
    { type: "text", text: "Try plums.", providerMetadata: { obsolete: { data: secret } } },
  ],
};
const message = {
  id: "current",
  role: "user",
  content: secret,
  metadata: { memory: secret },
  parts: [...hidden, { type: "text", text: "What fruit?", hidden: secret }],
};
const saved = {
  thread: { id },
  messages: [
    { role: "system", id: "injected", parts: [{ type: "text", text: secret }] },
    assistant,
  ],
};
const auth = mock(async (): Promise<{ userId: string | null }> => ({ userId: "fictional-clerk" }));
const save = mock(async (_request: unknown) => ({ ok: true }));
const read = mock(async (_request: unknown) => ({
  data: { messages: [...saved.messages, message], context: secret, memories: [secret] },
  error: null,
}));
const hosted = mock(async () => [{ memory: secret }]);
const mise = mock(({ threadId }: { threadId?: string }) => threadId);
const budget = mock(async (): Promise<Response | null> => null);
const limit = mock(async () => ({ success: true }));
const model = new MockLanguageModelV4({
  doStream: async () => ({
    stream: new ReadableStream<LanguageModelV4StreamPart>({
      start(controller) {
        controller.enqueue({ type: "stream-start", warnings: [] });
        controller.enqueue({ type: "reasoning-start", id: "private" });
        controller.enqueue({ type: "reasoning-delta", id: "private", delta: secret });
        controller.enqueue({ type: "reasoning-end", id: "private" });
        controller.enqueue({ type: "text-start", id: "answer" });
        controller.enqueue({ type: "text-delta", id: "answer", delta: "Use ripe plums." });
        controller.enqueue({ type: "text-end", id: "answer" });
        controller.enqueue({
          type: "finish",
          finishReason: { unified: "stop", raw: "stop" },
          usage: {
            inputTokens: { total: 42, noCache: 42, cacheRead: 0, cacheWrite: 0 },
            outputTokens: { total: 4, text: 4, reasoning: 0 },
          },
        });
        controller.close();
      },
    }),
  }),
});

mock.module("@clerk/nextjs/server", () => ({ auth }));
mock.module("@/data/supabase/profiles", () => ({
  getSupabaseUserId: async () => ({ data: "fictional-owner", error: null }),
}));
mock.module("@/lib/chat/chat-store", () => ({
  getContext: read,
  saveChat: save,
  loadChat: async () => ({ data: saved, error: null }),
  createChat: async () => ({ data: id, error: null }),
}));
mock.module("@/data/supabase/chat", () => ({
  getLatestThreadByFeature: async () => ({ data: { id }, error: null }),
  updateThreadRouting: async () => ({ ok: true }),
}));
mock.module("@/lib/rate-limit/llm", () => ({ checkLlmMessageLimit: limit }));
mock.module("@/lib/api/plan-budget-gate", () => ({ requirePlanBudget: budget }));
mock.module("@/lib/plans/llm-budget-hooks", () => ({ createLlmBudgetHooks: () => ({}) }));
mock.module("@mem0/vercel-ai-provider", () => ({ getMemories: hosted, addMemories: hosted }));
mock.module("@ai-sdk/openai", () => ({ openai: () => model }));
mock.module("@/lib/runtime/memory-availability", () => ({ getMemoryAvailabilityCached: hosted }));
mock.module("@/components/layout/page", () => ({ default: () => null }));
mock.module("@/components/chat/chat", () => ({ Chat: () => null }));

const realMise = { ...(await import("@/lib/llm/mise-tool")) };

mock.module("@/lib/llm/mise-tool", () => ({
  ...realMise,
  createMisePlanTool(options: Parameters<typeof realMise.createMisePlanTool>[0]) {
    mise(options);
    return realMise.createMisePlanTool(options);
  },
}));

const { POST } = await import("@/app/api/ai/remy/route");
const { ensureRemyPlannerThread } = await import("@/lib/remy/planner-thread");
const { default: RemyPage } = await import("@/app/remy/[slug]/page");

function post(body: Record<string, unknown>) {
  return POST(
    new Request("https://organic.test/api/ai/remy", {
      method: "POST",
      body: JSON.stringify({ id, ...body }),
    })
  );
}

beforeEach(() => {
  model.doStreamCalls.length = 0;
  for (const fn of [read, save, hosted, auth, mise, limit, budget]) fn.mockClear();
});

describe("Remy's personal memory boundary", () => {
  for (const memory of [false, true, undefined]) {
    test(`memory=${memory} cannot activate a private store or replay hidden parts`, async () => {
      const response = await post({
        memory,
        message,
        instructions: secret,
        tools: { search_memories: {} },
      });
      const wire = await response.text();

      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toContain("no-store");
      expect(wire).toContain("Use ripe plums.");
      expect(wire).not.toContain("data-mem0");
      expect(wire).not.toContain(secret);
      expect(hosted).not.toHaveBeenCalled();
      expect(read).toHaveBeenCalledWith(
        expect.objectContaining({ chatId: id, memoryEnabled: false })
      );
      expect(JSON.stringify(read.mock.calls)).not.toContain(secret);
      expect(save).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(save.mock.calls)).not.toContain(secret);
      expect(JSON.stringify(save.mock.calls[1])).toContain("Use ripe plums.");
      expect(model.doStreamCalls).toHaveLength(1);
      const call = model.doStreamCalls[0];
      const prompt = JSON.stringify(call.prompt);

      expect(prompt).toContain("Personal memory is unavailable");
      expect(prompt).not.toContain(secret);
      expect(prompt).toContain("Fictional plum tart");
      expect(prompt).toContain("mise-ack");
      expect(prompt).toContain("https://recipe.test/plums");
      expect(prompt).toContain("Try plums.");
      expect(prompt.match(/What fruit\?/g)).toHaveLength(1);
      expect(mise).toHaveReturnedWith(id);
      expect(call.tools?.map((tool) => tool.name).sort()).toEqual([
        "fetch_recipe",
        "mise_plan",
        "prep_plan",
      ]);
    });
  }

  for (const flags of [
    { isTmpChat: true, persistToSupabase: true },
    { isTmpChat: true },
    { persistToSupabase: false },
  ]) {
    test(`temporary wins over legacy persistence flags ${JSON.stringify(flags)}`, async () => {
      const response = await post({
        ...flags,
        memory: true,
        messages: [...saved.messages, message],
      });

      expect(await response.text()).toContain("Use ripe plums.");
      expect(read).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      expect(hosted).not.toHaveBeenCalled();
      expect(mise).toHaveReturnedWith(undefined);
      const prompt = JSON.stringify(model.doStreamCalls[0].prompt);

      expect(prompt).toContain("Try plums.");
      expect(prompt).toContain("What fruit?");
      expect(prompt).not.toContain(secret);
      expect(prompt).toContain("Event plans created with mise_plan are transient");
      expect(prompt).not.toContain("plan persists across sessions");
      expect(prompt).not.toContain("Fictional plum tart"); // untrusted temporary tool output
    });
  }

  test("a single-message temporary request never falls through to saved history", async () => {
    const response = await post({ isTmpChat: true, message });

    expect(await response.text()).toContain("Use ripe plums.");
    expect(read).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(hosted).not.toHaveBeenCalled();
  });

  test("invalid flags, bad parts and a hidden-only final turn never replay an earlier turn", async () => {
    for (const body of [
      { isTmpChat: "true", message },
      { persistToSupabase: "false", message },
      { message: { ...message, parts: [null] } },
      { message: assistant },
      { isTmpChat: true, messages: [message, { ...message, parts: hidden }] },
    ]) {
      expect((await post(body)).status).toBe(400);
    }
    expect(read).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(hosted).not.toHaveBeenCalled();
    expect(model.doStreamCalls).toHaveLength(0);
  });

  test("authentication, budget and rate limits run before chat or model access", async () => {
    auth.mockResolvedValueOnce({ userId: null });
    expect((await post({ message })).status).toBe(401);
    budget.mockResolvedValueOnce(new Response("blocked", { status: 403 }));
    expect((await post({ message })).status).toBe(403);
    limit.mockResolvedValueOnce({ success: false });
    expect((await post({ message })).status).toBe(429);
    expect(read).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(hosted).not.toHaveBeenCalled();
    expect(model.doStreamCalls).toHaveLength(0);
  });

  test("the full page and planner dock both strip hidden results before client serialization", async () => {
    const planner = await ensureRemyPlannerThread();
    const page = await RemyPage({
      params: Promise.resolve({ slug: id }),
      searchParams: Promise.resolve({}),
    });

    expect(planner.ok).toBeTrue();
    for (const output of [planner, page.props]) {
      const serialized = JSON.stringify(output);

      expect(serialized).not.toContain(secret);
      expect(serialized).toContain("Fictional plum tart");
      expect(serialized).toContain("Try plums.");
    }
  });
});
