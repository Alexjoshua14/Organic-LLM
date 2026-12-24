import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";
import * as ai from "ai";
import { tool } from "ai";
import * as next from "next/server";
import { z } from "zod";

import * as encryption from "@/lib/crypto/message-encryption";
import {
  emptyJevStageBundle,
  type JevStageSnapshot,
  type JevStageTurnInsight,
} from "@/lib/jev-stage/schema";
import type { JevApprovalDecision } from "@/lib/jev-stage/approval-schema";
import type { Proposal } from "@/lib/jev-stage/approval-ledger";

// Exercise the real route, replay path, fenced head, encryption and approval executor.
// Substitute only in-process services. Faults can occur either side of a SQL commit.
const owner = crypto.randomUUID();
const requestId = crypto.randomUUID();
const proposal: Proposal = {
  id: "proposal-1",
  title: "Save issue",
  requestId,
  model: "mock",
  request: "Example",
  toolCallId: "call-1",
  toolName: "ergon_save_issue",
  input: { title: "private fixture" },
  detail: "Synthetic issue",
  reason: "Review",
  estimatedUsd: null,
};
const clock = Date.now;
const keys = new Map<string, string>();
type Row = { version: number; ciphertext: string };
let row: Row | null;
let fault: (version: number) => "before" | "after" | "conflict" | undefined;
let decision: JevApprovalDecision;
const execute = mock(
  async (_input: unknown, _options: unknown): Promise<unknown> => ({ identifier: "EX-1" })
);
const summarize = mock(async (_options: unknown) => ({ text: "A synthetic read summary." }));
const budget = mock(async (): Promise<Response | null> => null);
const schedule = mock(() => {});
const appTools = mock(async (_owner: string, _stage: unknown, _key: string) => ({
  read_strata_page: tool({ inputSchema: z.object({ title: z.string() }).strict(), execute }),
  ergon_save_issue: tool({ inputSchema: z.object({ title: z.string() }).strict(), execute }),
}));

mock.module("ai", () => ({ ...ai, generateText: summarize }));
mock.module("@/lib/plans/llm-budget-hooks", () => ({ createLlmBudgetHooks: () => ({}) }));
mock.module("next/server", () => ({ ...next, after: () => {} }));
mock.module("@/lib/admin/lab-access", () => ({
  requireLabAccess: async () => ({ sbUserId: owner, clerkUserId: "clerk" }),
}));
mock.module("@/lib/api/plan-budget-gate", () => ({ requirePlanBudget: budget }));
mock.module("@/lib/jev-stage/limit", () => ({ checkJevStageLimit: async () => true }));
mock.module("@/lib/jev-stage/design", () => ({
  scheduleJevStageDesign: schedule,
  retryJevStageDesign: schedule,
  cancelJevStageDesign: schedule,
}));
mock.module("@/lib/jev-stage/specialists", () => ({
  scheduleJevStageSpecialists: schedule,
  recoverJevStageSpecialists: schedule,
  cancelJevStageSpecialist: schedule,
}));
mock.module("@/lib/jev-stage/app-tools", () => ({
  createJevAppTools: appTools,
  JEV_APP_TOOL_INSTRUCTIONS: "",
}));
mock.module("@/config/memory-qdrant-client", () => ({ getMemoryQdrantClient: () => ({}) }));
mock.module("@/lib/stage/agent", () => ({
  createStageTurnTools: () => ({}),
  modelForTier: () => "mock",
}));
mock.module("@/lib/crypto/message-encryption", () => ({
  ...encryption,
  ...encryption.createMessageEncryptionService({
    activeKeyId: "test",
    keyRegistry: { test: crypto.randomUUID() },
  }),
}));
mock.module("@/lib/redis/redis", () => ({
  redis: {
    get: async (key: string) => keys.get(key) ?? null,
    set: async (key: string, value: string) => {
      if (keys.has(key)) return null;
      keys.set(key, value);
      return "OK";
    },
    hget: async () => null,
    zrange: async () => [],
    eval: async (script: string, [key]: string[], [token]: string[]) => {
      if (keys.get(key!) !== token) return 0;
      if (script.includes("DEL")) keys.delete(key!);
      return 1;
    },
  },
}));
mock.module("@/lib/supabase/supabase-admin", () => ({
  supabaseAdmin: {
    from(table: string) {
      expect(table).toBe("jev_stage_heads");
      let pending: Row | undefined;
      const filters = new Map<string, unknown>();
      return {
        select() {
          return this;
        },
        eq(column: string, value: unknown) {
          filters.set(column, value);
          return this;
        },
        insert(value: Row & { owner_id: string }) {
          expect(value.owner_id).toBe(owner);
          pending = value;
          return this;
        },
        update(value: Row) {
          pending = value;
          return this;
        },
        async maybeSingle() {
          if (!pending || pending.version !== 1) expect(filters.get("owner_id")).toBe(owner);
          if (!pending) return { data: row, error: null };
          if (row && pending.version === 1) return { data: null, error: { code: "23505" } };
          if (row && filters.get("version") !== row.version) return { data: null, error: null };
          const fail = fault(pending.version);
          if (fail === "conflict") return { data: null, error: null };
          if (fail === "before") throw new Error("save failed");
          row = pending;
          if (fail === "after") throw new Error("ack lost");
          return { data: { version: row.version }, error: null };
        },
      };
    },
  },
}));

const { GET, POST } = await import("@/app/api/prototypes/jev-stage/route");
const store = await import("@/lib/jev-stage/store");
const { runJevStageTurn } = await import("@/lib/jev-stage/turn");

const post = (body: unknown) =>
  POST(
    new Request("https://stage.invalid", {
      method: "POST",
      body: JSON.stringify(body),
    })
  );
const get = async (): Promise<JevStageSnapshot> => {
  const response = await GET();
  expect(response.status).toBe(200);
  return response.json();
};

beforeEach(async () => {
  row = null;
  keys.clear();
  fault = () => undefined;
  schedule.mockClear();
  execute.mockClear();
  appTools.mockClear();
  budget.mockClear();
  summarize.mockClear();
  await seed(proposal);
});

async function seed(pending: Proposal) {
  const bundle = emptyJevStageBundle();
  bundle.stage.revision = 1;
  bundle.stage.messages = [
    { id: requestId, role: "user", text: "Example" },
    { id: "answer", role: "assistant", text: "Review this proposal." },
  ];
  bundle.insights = [{ turnId: requestId } as JevStageTurnInsight];
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([owner, "Example", null, null, false]))
    .digest("hex");
  const lease = (await store.acquireJevStageLease(owner))!;
  const saved = await store.finishJevStageRequest(
    owner,
    requestId,
    lease,
    clock() + 10_000,
    bundle,
    [pending],
    fingerprint,
    0
  );
  await store.releaseJevStageLease(owner, lease);
  const card = saved.approvals[0]!;
  decision = {
    action: "decide-approval",
    id: card.id,
    version: card.version,
    snapshotVersion: saved.version,
    approved: true,
    idempotencyKey: card.idempotencyKey,
  };
}
afterEach(() => {
  Date.now = clock;
});

test("a lost done event is recovered by GET and same-ID POST from the same durable head", async () => {
  keys.clear();
  const loaded = await get();
  expect(loaded.stage.messages.at(-1)?.text).toBe("Review this proposal.");
  expect(loaded.approvals[0]?.idempotencyKey).toBe(decision.idempotencyKey);
  expect(JSON.stringify(loaded)).not.toContain("private fixture");
  expect(row!.ciphertext).toStartWith("enc:v1:");
  expect(row!.ciphertext).not.toContain("private fixture");
  const response = await post({ requestId, message: "Example" });
  const events = (await response.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
  expect(events.at(-1)).toMatchObject({
    type: "done",
    replayed: true,
    snapshot: {
      approvals: loaded.approvals,
      version: loaded.version,
      stage: loaded.stage,
    },
  });
  expect(JSON.stringify(events)).not.toContain("private fixture");
  await expect(
    runJevStageTurn({
      requestId,
      ownerId: owner,
      clerkUserId: "clerk",
      message: "Changed",
      emit: () => {},
    })
  ).rejects.toThrow("different turn");
  expect(budget).not.toHaveBeenCalled();
  expect(schedule).not.toHaveBeenCalled();
  expect(appTools).not.toHaveBeenCalled();
  expect(execute).not.toHaveBeenCalled();
  expect(row!.version).toBe(1);
});

test("a stale tab, bad key, altered decision or lost compare-and-save cannot execute", async () => {
  expect((await post({ ...decision, snapshotVersion: 0 })).status).toBe(409);
  expect((await post({ ...decision, idempotencyKey: crypto.randomUUID() })).status).toBe(409);
  expect((await post({ ...decision, input: { title: "changed" } })).status).toBe(400);
  fault = () => "conflict";
  expect((await post(decision)).status).toBe(409);
  expect((await get()).approvals).toHaveLength(1);
  expect(execute).not.toHaveBeenCalled();
});

test("the winning decision runs once and all identical retries return its status and receipt", async () => {
  let release!: () => void;
  let started!: () => void;
  const dispatched = new Promise<void>((resolve) => {
    started = resolve;
  });
  execute.mockImplementationOnce(async () => {
    started();
    await new Promise<void>((resolve) => {
      release = resolve;
    });
    return { identifier: "EX-1" };
  });
  const first = post(decision);
  await dispatched;
  const concurrent = await post(decision);
  expect(concurrent.status).toBe(202);
  expect(await concurrent.json()).toMatchObject({
    replayed: true,
    attempt: { status: "executing" },
  });
  expect((await post({ ...decision, approved: false })).status).toBe(409);
  expect((await post({ ...decision, note: "new" })).status).toBe(409);
  expect((await get()).approvals).toEqual([]);
  release();
  const result = await (await first).json();
  expect(result).toMatchObject({
    replayed: false,
    attempt: { status: "succeeded", reply: "Action confirmed (EX-1)." },
  });
  const again = await (await post(decision)).json();
  expect(again.attempt).toEqual(result.attempt);
  expect(again.replayed).toBe(true);
  expect(again.snapshot.stage.messages).toHaveLength(4);
  expect(execute).toHaveBeenCalledTimes(1);
  expect(execute.mock.calls[0]![0]).toEqual(proposal.input);
  expect(execute.mock.calls[0]![1]).toMatchObject({
    context: { idempotencyKey: decision.idempotencyKey },
  });
  expect(appTools.mock.calls[0]![2]).toBe(decision.idempotencyKey);
  expect(budget).toHaveBeenCalledTimes(1);
});

test("simultaneous decline and approve have a single winner", async () => {
  const decline = { ...decision, approved: false };
  const [a, b] = await Promise.all([post(decline), post(decision)]);
  expect([a.status, b.status].sort()).toEqual([200, 409]);
  const winner = a.status === 200 ? decline : decision;
  expect((await (await post(winner)).json()).replayed).toBe(true);
  expect(execute).toHaveBeenCalledTimes(winner.approved ? 1 : 0);
  expect((await get()).attempts).toHaveLength(1);
});

test("a lost claim acknowledgement never resumes the action", async () => {
  fault = (version) => (version === 2 ? "after" : undefined);
  expect((await post(decision)).status).toBe(500);
  expect((await post(decision)).status).toBe(202);
  Date.now = () => clock() + 61_000;
  expect((await get()).attempts[0]?.status).toBe("failed");
  expect((await (await post(decision)).json()).attempt.status).toBe("failed");
  expect(execute).not.toHaveBeenCalled();
});

test("a lost dispatch acknowledgement is uncertain even before the connector starts", async () => {
  fault = (version) => (version === 3 ? "after" : undefined);
  expect((await post(decision)).status).toBe(500);
  expect(execute).not.toHaveBeenCalled();
  Date.now = () => clock() + 331_000;
  expect((await (await post(decision)).json()).attempt.status).toBe("unknown");
  expect(execute).not.toHaveBeenCalled();
});

test("a lost receipt acknowledgement retries only the local save", async () => {
  fault = (version) => (version === 4 ? "after" : undefined);
  expect((await (await post(decision)).json()).attempt.status).toBe("succeeded");
  expect((await get()).stage.messages).toHaveLength(4);
  expect(execute).toHaveBeenCalledTimes(1);
});

test("connector success followed by persistent save failure is never retried as a write", async () => {
  fault = (version) => (version === 4 ? "before" : undefined);
  expect((await post(decision)).status).toBe(500);
  expect((await post(decision)).status).toBe(202);
  Date.now = () => clock() + 331_000;
  expect((await get()).attempts[0]?.status).toBe("unknown");
  expect((await (await post(decision)).json()).attempt.status).toBe("unknown");
  expect(execute).toHaveBeenCalledTimes(1);
});

test("an ambiguous connector failure stays unknown after reload", async () => {
  execute.mockRejectedValueOnce(new Error("private fixture"));
  const result = await (await post(decision)).json();
  expect(result.attempt.status).toBe("unknown");
  expect(JSON.stringify(result)).not.toContain("private fixture");
  expect((await get()).attempts[0]).toEqual(result.attempt);
  expect((await (await post(decision)).json()).attempt).toEqual(result.attempt);
  expect(execute).toHaveBeenCalledTimes(1);
});

test("budget denial leaves the proposal available, and revoked access fails before dispatch", async () => {
  budget.mockResolvedValueOnce(new Response(null, { status: 402 }));
  expect((await post(decision)).status).toBe(402);
  expect((await get()).approvals).toHaveLength(1);
  appTools.mockRejectedValueOnce(new Error("No longer connected"));
  expect((await (await post(decision)).json()).attempt.status).toBe("failed");
  expect((await (await post(decision)).json()).attempt.status).toBe("failed");
  expect(execute).not.toHaveBeenCalled();
  expect(summarize).not.toHaveBeenCalled();
});

test("a partial result with an identifier is not a success receipt", async () => {
  execute.mockResolvedValueOnce({ partial: true, identifier: "EX-1" });
  expect((await (await post(decision)).json()).attempt.status).toBe("unknown");
  expect((await (await post(decision)).json()).attempt.status).toBe("unknown");
  expect(execute).toHaveBeenCalledTimes(1);
  expect(summarize).not.toHaveBeenCalled();
});

test("a reset during dispatch cannot post into the new Stage or revive the old decision", async () => {
  execute.mockImplementationOnce(async () => {
    expect((await post({ action: "reset" })).status).toBe(200);
    return { ok: true };
  });
  expect((await (await post(decision)).json()).attempt.status).toBe("succeeded");
  const fresh = await get();
  expect(fresh.stage.messages).toHaveLength(0);
  expect(fresh.approvals).toHaveLength(0);
  expect(fresh.attempts).toHaveLength(0);
  expect((await (await post(decision)).json()).replayed).toBe(true);
  expect(execute).toHaveBeenCalledTimes(1);
});

test("a cost-approved read uses a tool-free ZDR summary once, then replays the saved answer", async () => {
  row = null;
  await seed({ ...proposal, toolName: "read_strata_page", estimatedUsd: 0.6 });
  execute.mockResolvedValueOnce({ ok: true, sections: [] });
  const first = await (await post(decision)).json();
  expect(first.attempt).toMatchObject({ status: "succeeded", reply: "A synthetic read summary." });
  expect((await (await post(decision)).json()).attempt).toEqual(first.attempt);
  expect(summarize).toHaveBeenCalledTimes(1);
  const options = summarize.mock.calls[0]![0];
  expect(options).toMatchObject({ providerOptions: { gateway: { zeroDataRetention: true } } });
  expect(options).not.toHaveProperty("tools");
  expect(execute).toHaveBeenCalledTimes(1);
});
