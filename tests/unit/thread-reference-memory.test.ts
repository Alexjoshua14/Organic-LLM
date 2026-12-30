import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import * as clerk from "@clerk/nextjs/server";
import * as ai from "ai";

import { MockSupabaseClient } from "../helpers/mock-supabase";
import { POST as threadReferencePost } from "@/app/api/thread-references/route";
import { GET as threadMeta } from "@/app/api/chat/[id]/arcadia/thread-meta/route";
import { POST as regenerateSummary } from "@/app/api/chat/[id]/arcadia/regenerate-summary/route";
import * as chats from "@/data/supabase/chat";
import * as profiles from "@/data/supabase/profiles";
import * as gate from "@/lib/api/plan-budget-gate";
import * as metrics from "@/lib/chat/thread-reference-metrics-server";
import {
  resolveThreadReference,
  resolveThreadReferenceVoiceSeed,
} from "@/lib/chat/thread-reference-resolver";
import { threadReferenceVoicePointer } from "@/lib/chat/thread-reference-voice-seed";
import * as encryption from "@/lib/crypto/message-encryption";
import * as chatHelpers from "@/lib/llm/chat-helpers";
import { createThreadReferenceTool } from "@/lib/llm/thread-reference-tool";
import * as authority from "@/lib/memory/lifecycle/authority";
import * as derivatives from "@/lib/memory/lifecycle/derivatives";
import * as budgets from "@/lib/plans/llm-budget-hooks";
import * as limits from "@/lib/rate-limit/arcadia-chat-settings";
import * as referenceLimits from "@/lib/rate-limit/thread-reference";
import * as supabase from "@/lib/supabase/server";

const originalRedis = { ...(await import("@/lib/redis/redis")) };
const ownerId = "fictional-owner";
const threadId = "38f7c69e-d5a6-4a2d-a25b-4de75f21b61f";
const pointer = { ownerId, threadId };
const older = "Older notes described watercolor classes on Tuesday evenings";
const newer = "Recent notes describe charcoal classes on Friday afternoons";
const now = "2032-05-01T08:00:00.000Z";
const params = { params: Promise.resolve({ id: threadId }) };
const spies: Array<{ mockRestore(): void }> = [];
const cache = new Map<string, string>();
const prompts: string[] = [];
const reads: string[] = [];
let generation: number | null;
let canonical: string | null;
let revokeOn: string;
let networkAttempts: number;
let model: () => Promise<string>;
let signedInOwner: string;
let budgetBlocked: boolean;

function revokeWhen(stage: string) {
  if (revokeOn === stage) generation = null;
}

beforeEach(() => {
  generation = 0;
  canonical = "Canonical fictional summary";
  signedInOwner = ownerId;
  budgetBlocked = false;
  revokeOn = "";
  networkAttempts = 0;
  model = async () => (generation ? newer : older);
  prompts.length = 0;
  reads.length = 0;
  cache.clear();
  const client = new MockSupabaseClient();
  const thread = {
    id: threadId,
    owner_id: ownerId,
    created_at: now,
    updated_at: now,
    title: "Art class",
    feature: "arcadia",
    conversation_summary: "stale legacy preview",
  };
  client.insertThreads([thread]);
  mock.module("@/lib/redis/redis", () => ({
    redis: {
      get: async (key: string) => {
        reads.push(key);
        revokeWhen("cache");
        return cache.get(key) ?? null;
      },
      set: async (key: string, value: string) => {
        cache.set(key, value);
        return "OK";
      },
    },
  }));
  spies.push(
    spyOn(globalThis, "fetch").mockImplementation((async () => {
      networkAttempts++;
      throw new Error("Unexpected network access");
    }) as unknown as typeof fetch),
    spyOn(clerk, "auth").mockResolvedValue({ userId: "fictional-signed-in-user" } as never),
    spyOn(profiles, "getSupabaseUserId").mockImplementation(async () => ({
      data: signedInOwner,
      error: null,
    })),
    spyOn(supabase, "supabaseServer").mockResolvedValue(client as never),
    spyOn(chats, "getThreadOwnerContext").mockResolvedValue({
      data: { ownerId },
      error: null,
    } as never),
    spyOn(chats, "getConversationSummary").mockImplementation(async () => ({
      data: canonical,
      error: null,
    })),
    spyOn(chats, "getThreadScreen").mockImplementation(async () => ({
      data: {
        title: thread.title,
        summary: canonical,
        messages: [
          {
            id: "before",
            role: "user",
            parts: [{ type: "text", text: "Original watercolor discussion" }],
          },
          {
            id: "after",
            role: "user",
            parts: [{ type: "text", text: "Later charcoal discussion" }],
          },
        ],
      },
      error: null,
    })),
    spyOn(authority, "memoryPermit").mockImplementation(async (owner, requested = true) =>
      requested && owner === ownerId && generation !== null
        ? { generation, enabled: true, sequence: 9, invalidated_at: now }
        : null
    ),
    spyOn(authority, "memoryStillCurrent").mockImplementation(
      async (owner, captured) =>
        owner === ownerId && generation !== null && captured?.generation === generation
    ),
    spyOn(derivatives, "eligibleSummaryMessages").mockImplementation(
      async (_thread, messages, snapshot) =>
        snapshot.generation ? messages.filter((message) => message.id === "after") : messages
    ),
    spyOn(metrics, "recordThreadReferenceMetric").mockImplementation(() => undefined),
    spyOn(encryption, "encryptForStorage").mockImplementation((text, context) =>
      JSON.stringify([context, text])
    ),
    spyOn(encryption, "decryptFromStorage").mockImplementation((value, context) => {
      const [stored, text] = JSON.parse(value);
      if (JSON.stringify(stored) !== JSON.stringify(context)) throw new Error("Wrong cache scope");
      return text;
    }),
    spyOn(referenceLimits, "canGenerateThreadEssence").mockResolvedValue(true),
    spyOn(budgets, "createOwnerLlmBudgetHooks").mockImplementation(async () => {
      revokeWhen("budget");
      return {} as never;
    }),
    spyOn(ai, "generateText").mockImplementation(async (args) => {
      prompts.push(String(args.prompt));
      const text = await model();
      revokeWhen("model");
      return { text } as never;
    }),
    spyOn(gate, "requirePlanBudget").mockImplementation(async () =>
      budgetBlocked ? new Response(null, { status: 429 }) : null
    ),
    spyOn(limits, "checkArcadiaSettingsSummaryLimit").mockResolvedValue({ success: true } as never),
    spyOn(chatHelpers, "regenerateChatSummary").mockResolvedValue({
      data: "Canonical fictional summary",
      error: null,
      previewUpdated: true,
    })
  );
});

afterEach(() => {
  mock.module("@/lib/redis/redis", () => originalRedis);
  for (const spy of spies.splice(0).reverse()) spy.mockRestore();
  expect(networkAttempts).toBe(0);
});

test("owner and generation precede cache reads and old history cannot rebuild the label", async () => {
  const previous = await resolveThreadReference({ ...pointer, memoryGeneration: 0 });
  expect(previous?.essence).toBe(older);
  expect((await resolveThreadReference({ ...pointer, memoryGeneration: 0 }))?.essence).toBe(older);
  expect(prompts).toHaveLength(1);
  expect(reads.every((key) => key.startsWith("thread-reference:v2:"))).toBe(true);
  expect(
    await resolveThreadReference({ ...pointer, ownerId: "another", memoryGeneration: 0 })
  ).toBeNull();
  expect(reads).toHaveLength(2);

  generation = 1;
  canonical = null;
  const updated = await resolveThreadReference({
    ...pointer,
    memoryGeneration: 1,
    includeContext: true,
  });
  expect(updated?.essence).toBe(newer);
  expect(updated?.summary).toBe("");
  expect(updated?.messages?.[0].text).toContain("Original watercolor");
  expect(prompts[1]).toContain("Later charcoal");
  expect(prompts[1]).not.toContain("watercolor");
  expect(prompts[1]).not.toContain("Canonical fictional summary");
  expect(reads[2]).not.toBe(reads[0]);
});

test.each(["turn-off", "account-off", "stale"])(
  "%s retains explicit source navigation without a derived label or summary",
  async (scenario) => {
    if (scenario === "account-off") generation = null;
    if (scenario === "stale") generation = 1;
    const tool = createThreadReferenceTool(ownerId, scenario === "turn-off" ? null : 0);
    const output = await tool.execute!(
      { threadId },
      { toolCallId: "fictional-call", messages: [] }
    );
    expect(output).toMatchObject({
      success: true,
      id: threadId,
      title: "Art class",
      summary: "",
      source: "fallback",
    });
    expect(JSON.stringify(output)).toContain("Original watercolor");
    expect(reads).toHaveLength(0);
    expect(prompts).toHaveLength(0);
  }
);

test.each(["budget", "model", "cache"])(
  "revocation during %s cannot return the old summary or label",
  async (step) => {
    if (step === "cache") await resolveThreadReference({ ...pointer, memoryGeneration: 0 });
    revokeOn = step;
    const result = await resolveThreadReference({
      ...pointer,
      memoryGeneration: 0,
      includeContext: true,
    });
    expect(result).toMatchObject({ source: "fallback", summary: "" });
    expect(result?.essence).not.toBe(older);
    if (step === "budget") expect(prompts).toHaveLength(0);
    if (step !== "cache") expect(cache.size).toBe(0);
  }
);

test("a waiting label job cannot cross a correction into the next generation", async () => {
  let release!: (value: string) => void;
  let start!: () => void;
  const started = new Promise<void>((resolve) => {
    start = resolve;
  });
  model = () =>
    new Promise<string>((resolve) => {
      release = resolve;
      start();
    });
  const old = resolveThreadReference({ ...pointer, memoryGeneration: 0 });
  await started;
  generation = 1;
  canonical = null;
  model = async () => newer;
  const fresh = await resolveThreadReference({ ...pointer, memoryGeneration: 1 });
  release(older);
  expect(fresh?.essence).toBe(newer);
  expect((await old)?.source).toBe("fallback");
  expect(cache.size).toBe(1);
  expect(prompts).toHaveLength(2);
});

function request(body: unknown) {
  return new Request("https://example.test/api/thread-references", {
    method: "POST",
    body: JSON.stringify(body),
    headers: { "Content-Type": "application/json" },
  });
}

test("the plan gate cannot block owned navigation and prevents label spend", async () => {
  budgetBlocked = true;
  const blocked = await threadReferencePost(request({ threadId, memory: true }));
  expect((await blocked.json()).data).toMatchObject({
    id: threadId,
    source: "fallback",
    title: "Art class",
  });
  expect(prompts).toHaveLength(0);
  expect(reads).toHaveLength(0);
  budgetBlocked = false;
  const allowed = await threadReferencePost(request({ threadId, memory: true }));
  expect((await allowed.json()).data).toMatchObject({
    id: threadId,
    source: "generated",
    essence: older,
  });
  expect(prompts).toHaveLength(1);
});

test("the browser only receives a voice pointer and the session rechecks the owner and generation", async () => {
  const response = await threadReferencePost(request({ threadId, memory: true, variant: "voice" }));
  const { voiceSeed, data } = await response.json();
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect(data).not.toHaveProperty("summary");
  expect(data).not.toHaveProperty("messages");
  expect(JSON.parse(voiceSeed.progress)).toEqual({ memoryGeneration: 0 });
  const hydrated = await resolveThreadReferenceVoiceSeed(voiceSeed, ownerId, 0);
  expect(JSON.parse(hydrated!.progress).summary).toBe(canonical);
  expect(await resolveThreadReferenceVoiceSeed(voiceSeed, "another", 0)).toBeNull();
  const forged = await resolveThreadReferenceVoiceSeed(
    { ...voiceSeed, progress: "old cached summary", goal: "browser supplied instructions" },
    ownerId,
    0
  );
  expect(JSON.stringify(forged)).not.toMatch(/old cached summary|browser supplied instructions/);
  expect(JSON.parse(forged!.progress).summary).toBe("");
  generation = 1;
  const resumed = await resolveThreadReferenceVoiceSeed(voiceSeed, ownerId, 1);
  expect(JSON.parse(resumed!.progress).summary).toBe("");
  expect(prompts).toHaveLength(0);
});

test("voice-off and source-off each suppress the rolling summary", async () => {
  for (const [source, voice] of [
    [0, null],
    [null, 0],
  ] as const) {
    const seed = await resolveThreadReferenceVoiceSeed(
      threadReferenceVoicePointer(threadId, source),
      ownerId,
      voice
    );
    expect(JSON.parse(seed!.progress).summary).toBe("");
    expect(seed!.progress).toContain("Later charcoal");
  }
});

test("a rejected summary cannot be recovered from the old plaintext preview or regenerated draft", async () => {
  canonical = null;
  const response = await threadMeta(request({}), params);
  expect(response.headers.get("cache-control")).toContain("no-store");
  expect((await response.json()).data).toEqual({ title: "Art class", summary: null });
  const regenerated = await regenerateSummary(request({}), params);
  expect(regenerated.status).toBe(409);
  expect(await regenerated.text()).not.toContain("Canonical fictional summary");
});

test("Arcadia returns current eligible summaries only to the owner", async () => {
  expect((await (await threadMeta(request({}), params)).json()).data.summary).toBe(canonical);
  expect((await (await regenerateSummary(request({}), params)).json()).data).toBe(canonical);
  signedInOwner = "somebody-else";
  expect((await threadMeta(request({}), params)).status).toBe(403);
  expect((await regenerateSummary(request({}), params)).status).toBe(403);
});
