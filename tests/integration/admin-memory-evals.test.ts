import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import * as ai from "ai";
import * as navigation from "next/navigation";

import { mockModulePreservingReal } from "../helpers/module-mock";

import MemoryEvaluationPage from "@/app/admin/memory-evals/page";
import { GET as list, POST as start } from "@/app/api/admin/memory-evals/route";
import { GET as detail } from "@/app/api/admin/memory-evals/[id]/route";
import { GET as artifact } from "@/app/api/admin/memory-evals/[id]/artifacts/[index]/route";
import { GET as download } from "@/app/api/admin/memory-evals/[id]/export/route";
import { POST as chat } from "@/app/api/admin/memory-evals/[id]/chat/route";
import { POST as ingest } from "@/app/api/admin/memory-ingest-eval/route";
import { EVAL_PAGE_SIZE, EVAL_ROUTE, summarizeRun } from "@/lib/admin/memory-evals/contracts";
import { evaluationEvidence } from "@/lib/admin/memory-evals/ask";
import * as auth from "@/lib/admin/require-admin";
import * as plan from "@/lib/api/plan-budget-gate";
import * as evalGateway from "@/lib/evals/memory/gateway";
import { runMemoryEvaluation } from "@/lib/evals/memory/run";
import { evaluateFictionalSuite } from "@/lib/evals/memory/suite";
import * as events from "@/lib/memory/quality-events";
import * as limit from "@/lib/rate-limit/llm";
import * as supabase from "@/lib/supabase/supabase-admin";

const run = await runMemoryEvaluation({ mode: "offline" });
const id = run.id;
const requestId = crypto.randomUUID();
const context = { params: Promise.resolve({ id }) };
const at = (index: string) => ({ params: Promise.resolve({ id, index }) });
const admin = { sbUserId: "admin", clerkUserId: "signed-in-admin" };
const row = { id, mode: run.mode, created_at: run.startedAt, status: run.status };
const running = { ...row, status: "running" };
const saved = { ...row, artifact: run };
const read = (suffix = "") => new Request(`https://organic.test${EVAL_ROUTE}${suffix}`);
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request(read(), {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const gate = mock(async (): Promise<auth.AdminContext | null> => admin);
const budget = mock(async (): Promise<Response | null> => null);
const rate = mock(async () => ({ success: true }));
const event = mock(async (_args: events.RecordMemoryEventArgs) => {});
const verified = {
  text: "The evidence comes from the selected history.",
  providerMetadata: {
    gateway: { enabledZeroDataRetention: true, routing: { finalProvider: "openai" } },
  },
};
const generate = mock(async (_options: Record<string, unknown>) => verified);

// Each Supabase request consumes one scripted response. No Supabase or model call escapes the test.
const results: { data: unknown; error?: { code: string } }[] = [];
const queries: unknown[][][] = [];
const from = mock((table: string) => {
  if (table !== "memory_eval_runs") throw new Error("Unexpected table");
  const ops: unknown[][] = [];
  queries.push(ops);
  const builder: Record<string, unknown> = {};
  for (const op of [
    "select",
    "update",
    "insert",
    "order",
    "eq",
    "lt",
    "gte",
    "range",
    "single",
    "maybeSingle",
    "throwOnError",
  ]) {
    builder[op] = (...args: unknown[]) => {
      ops.push([op, ...args]);
      return builder;
    };
  }
  builder.then = (resolve: (result: unknown) => void, reject: (error: unknown) => void) => {
    const result = results.shift();
    if (!result) return reject(new Error("Unexpected query"));
    if (result.error && ops.some(([op]) => op === "throwOnError")) return reject(result.error);
    return resolve(result);
  };
  return builder;
});
const readSaved = () => results.push({ data: saved });
const duplicate = { data: null, error: { code: "23505" } };
const unavailable = { data: null, error: { code: "private db error" } };

let restores: (() => void)[];
beforeEach(() => {
  results.length = queries.length = 0;
  gate.mockReset().mockResolvedValue(admin);
  budget.mockReset().mockResolvedValue(null);
  rate.mockReset().mockResolvedValue({ success: true });
  event.mockClear();
  from.mockClear();
  generate.mockReset().mockResolvedValue(verified);
  restores = [
    mockModulePreservingReal("next/navigation", navigation, {
      notFound: () => {
        throw new Error("NOT_FOUND");
      },
    }),
    mockModulePreservingReal("@/lib/admin/require-admin", auth, { requireAdmin: gate }),
    mockModulePreservingReal("@/lib/api/plan-budget-gate", plan, { requirePlanBudget: budget }),
    mockModulePreservingReal("@/lib/rate-limit/llm", limit, { checkLlmMessageLimit: rate }),
    mockModulePreservingReal("@/lib/memory/quality-events", events, { recordMemoryEvent: event }),
    mockModulePreservingReal("@/lib/supabase/supabase-admin", supabase, {
      supabaseAdmin: { from } as unknown as typeof supabase.supabaseAdmin,
    }),
    mockModulePreservingReal("ai", ai, {
      generateText: generate as unknown as typeof ai.generateText,
    }),
  ];
});
afterEach(() => {
  for (const restore of restores.reverse()) restore();
});

describe("Private evaluation surfaces", () => {
  test("direct requests fail closed before storage, billing, generation or event recording", async () => {
    gate.mockResolvedValue(null);
    await expect(MemoryEvaluationPage()).rejects.toThrow("NOT_FOUND");
    for (const response of await Promise.all([
      list(read()),
      start(post({ mode: "gateway", requestId })),
      detail(read(), context),
      artifact(read(), at("0")),
      download(read(), context),
      chat(post({ question: "Explain" }), context),
      ingest(post({})),
    ])) {
      expect(response.status).toBe(403);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect(await response.text()).not.toContain(id);
    }
    expect(gate).toHaveBeenCalledTimes(8);
    expect(from).not.toHaveBeenCalled();
    expect(budget).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(event).not.toHaveBeenCalled();
  });

  test("cross-site, non-JSON, oversized and arbitrary launch data cannot submit a run", async () => {
    expect((await start(post({ requestId }, { "Sec-Fetch-Site": "cross-site" }))).status).toBe(403);
    expect((await chat(post({}, { origin: "https://untrusted.test" }), context)).status).toBe(403);
    expect((await start(post({ requestId }, { "Content-Type": "text/plain" }))).status).toBe(415);
    expect((await start(post({ requestId, text: "x".repeat(2000) }))).status).toBe(413);
    for (const input of [
      {},
      { requestId, artifact: {} },
      { requestId, mode: "live" },
      { requestId, provider: "other" },
      { requestId, cases: [] },
      { requestId, actor: admin },
    ]) {
      expect((await start(post(input))).status).toBe(400);
    }
    expect((await list(read("?offset=-1"))).status).toBe(400);
    expect((await detail(read(), { params: Promise.resolve({ id: "invalid" }) })).status).toBe(400);
    expect(from).not.toHaveBeenCalled();
    expect(budget).not.toHaveBeenCalled();
  });

  test("list pages omit artifacts, details summarize, drill-down and JSON export serve only this run", async () => {
    const stale = { ...running, created_at: "2020-01-01T00:00:00.000Z" };
    results.push({ data: [stale, ...Array(EVAL_PAGE_SIZE).fill(saved)] });
    const history = await list(read("?offset=20"));
    const page = await history.json();
    expect(page.entries).toHaveLength(EVAL_PAGE_SIZE);
    expect(page.hasMore).toBe(true);
    expect(page.entries[0].status).toBe("failed");
    expect(JSON.stringify(page)).not.toContain("artifact");
    expect(queries[0]).toContainEqual(["range", 20, 20 + EVAL_PAGE_SIZE]);
    expect(queries[0][0]).toEqual(["select", "id, mode, status, created_at"]);
    readSaved();
    readSaved();
    readSaved();
    const summary = await detail(read(), context);
    const selected = await artifact(read(), at("2"));
    const file = await download(read(), context);
    for (const response of [history, summary, selected, file]) {
      expect(response.status).toBe(200);
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
    }
    expect(await summary.json()).toEqual(summarizeRun(run));
    expect(await selected.json()).toEqual({ id, index: 2, artifact: run.cases[2] });
    expect(file.headers.get("Content-Disposition")).toBe(
      `attachment; filename="memory-evaluation-${id}.json"`
    );
    expect(await file.json()).toEqual(run);
    for (const query of queries.slice(1)) expect(query).toContainEqual(["eq", "id", id]);
  });

  test("losing admin access during a read suppresses history, metadata, artifacts and exports", async () => {
    results.push({ data: [saved] });
    for (const load of [
      () => list(read()),
      () => detail(read(), context),
      () => artifact(read(), at("0")),
      () => download(read(), context),
    ]) {
      if (!results.length) readSaved();
      gate.mockResolvedValueOnce(admin).mockResolvedValueOnce(null);
      const response = await load();

      expect(response.status).toBe(403);
      expect(response.headers.get("Content-Disposition")).toBeNull();
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      expect(await response.text()).not.toContain(id);
    }
  });

  test("past dataset revisions remain readable from their own serialized evidence", async () => {
    const prior = JSON.parse(JSON.stringify(saved));
    prior.artifact.metadata.fixtureVersion = "previous-built-in-suite";
    prior.artifact.metadata.fixtureHash = "earlier-fictional-fixture";
    prior.artifact.metadata.policyVersion = "previous-policy";
    results.push({ data: prior }, { data: prior });
    const response = await detail(read(), context);
    expect(response.status).toBe(200);
    expect((await response.json()).metadata).toEqual(prior.artifact.metadata);
    expect(await (await download(read(), context)).json()).toEqual(prior.artifact);
  });

  test("unavailable, mismatched, non-fictional or incomplete artifacts never reach preview, export or chat", async () => {
    results.push({ data: null }, { data: running });
    expect((await detail(read(), context)).status).toBe(404);
    expect((await download(read(), context)).status).toBe(409);
    for (const invalid of [
      { ...saved, id: crypto.randomUUID() },
      { ...saved, artifact: { ...run, id: crypto.randomUUID() } },
      { ...saved, artifact: { ...run, metadata: { ...run.metadata, dataset: "personal" } } },
      { ...saved, mode: "gateway" },
      {
        ...saved,
        artifact: {
          ...run,
          summaries: run.summaries.map((s) => ({ ...s, failedCases: s.failedCases + 1 })),
        },
      },
      { ...saved, artifact: { ...run, cases: run.cases.slice(1) } },
    ]) {
      results.push({ data: invalid });
      const response = await chat(post({ question: "Explain" }), context);
      expect(response.status).toBe(503);
      expect(await response.text()).not.toContain(run.cases[0].title);
    }
    readSaved();
    readSaved();
    expect((await artifact(read(), at("999"))).status).toBe(404);
    expect((await artifact(read(), at("-1"))).status).toBe(400);
    expect(generate).not.toHaveBeenCalled();
    expect(budget).not.toHaveBeenCalled();
  });

  test("lab code has no path to live memory, general chat, tools or arbitrary storage", () => {
    const modules = [
      "lib/admin/memory-evals/http.ts",
      "lib/admin/memory-evals/ask.ts",
      "data/supabase/memory-evals.ts",
    ];
    for (const file of modules)
      expect(readFileSync(file, "utf8")).toMatch(/^import "server-only";/);
    const sources = [...modules, "lib/admin/memory-evals/contracts.ts"];
    for (const directory of ["app/api/admin/memory-evals", "app/admin/memory-evals"])
      for (const file of readdirSync(directory, { recursive: true, encoding: "utf8" }))
        if (/\.tsx?$/.test(file)) sources.push(`${directory}/${file}`);

    for (const file of sources) {
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(
        /(?:@\/lib\/(?:memory|chat|llm|tools|integrations)\/|\/api\/(?:chat|memory|memories)\b)/
      );
      if (file !== "data/supabase/memory-evals.ts")
        expect(source).not.toMatch(/@\/(?:data\/supabase\/(?!memory-evals)|lib\/supabase\/)/);
    }
    const assistant = readFileSync("lib/admin/memory-evals/ask.ts", "utf8");
    expect(assistant).not.toMatch(
      /(?:fetch|openMemoryEvalStore|runMemoryEvaluation|streamText)\s*\(/
    );
  });

  test("migration closes direct client access and prevents competing workers per mode", () => {
    const sql = readFileSync("docs/migrations/memory_evals.sql", "utf8");
    expect(sql).toMatch(/ALTER TABLE public.memory_eval_runs ENABLE ROW LEVEL SECURITY/i);
    expect(sql).toMatch(
      /REVOKE ALL ON TABLE public.memory_eval_runs FROM PUBLIC, anon, authenticated, service_role/i
    );
    expect(sql.match(/GRANT [^;]+;/gi)?.every((grant) => grant.endsWith(" TO service_role;"))).toBe(
      true
    );
    expect(sql).not.toMatch(/CREATE POLICY/i);
    expect(sql).toMatch(
      /UNIQUE INDEX .* ON public.memory_eval_runs\(mode\) WHERE status = 'running'/i
    );
    expect(sql).toContain("'dataset', 'fictional'");
  });
});

describe("Durable runs", () => {
  test("the default executes built-in fiction only, reserves first and finishes by conditional update", async () => {
    results.push({ data: null }, { data: running }, { data: row });
    const response = await start(post({ requestId }));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      id,
      mode: "offline",
      status: "completed",
      createdAt: row.created_at,
    });
    expect(queries[0]).toContainEqual(["eq", "status", "running"]);
    expect(queries[0].some(([op, key]) => op === "lt" && key === "created_at")).toBe(true);
    expect(queries[1]).toContainEqual(["insert", { request_id: requestId, mode: "offline" }]);
    expect(queries[2]).toContainEqual(["eq", "id", id]);
    expect(queries[2]).toContainEqual(["eq", "mode", "offline"]);
    expect(queries[2]).toContainEqual(["eq", "status", "running"]);
    expect(queries[2].some(([op, key]) => op === "gte" && key === "created_at")).toBe(true);
    expect(queries[2][0][1]).toMatchObject({
      status: "completed",
      artifact: { id, metadata: { dataset: "fictional", simulated: true } },
    });
    expect(JSON.stringify(queries)).not.toContain(admin.clerkUserId);
    expect(generate).not.toHaveBeenCalled();
    expect(budget).not.toHaveBeenCalled();
  });

  test("a disconnected paid launch forwards the authenticated actor and saves a cancelled, unmeasured snapshot", async () => {
    const attempted = mock(async (): Promise<never> => {
      throw new Error("Cancelled runs must never dispatch");
    });
    const fakeGateway = mock(
      async (input: Parameters<typeof evalGateway.runGatewayEvaluation>[0]) =>
        evaluateFictionalSuite(
          { id: input.id, mode: "gateway", signal: input.signal },
          { screen: attempted, review: attempted }
        )
    );
    restores.push(
      mockModulePreservingReal("@/lib/evals/memory/gateway", evalGateway, {
        runGatewayEvaluation: fakeGateway,
      })
    );
    results.push(
      { data: null },
      { data: { ...running, mode: "gateway" } },
      { data: { ...row, mode: "gateway", status: "cancelled" } }
    );
    const request = new Request(post({ requestId, mode: "gateway" }), {
      signal: AbortSignal.abort(),
    });
    const response = await start(request);
    expect(response.status).toBe(201);
    expect(await response.json()).toMatchObject({ id, status: "cancelled", mode: "gateway" });
    expect(fakeGateway.mock.calls[0][0].actor).toEqual(admin);
    expect(fakeGateway.mock.calls[0][0].signal?.aborted).toBe(true);
    expect(attempted).not.toHaveBeenCalled();
    expect(queries[2][0][1]).toMatchObject({
      status: "cancelled",
      artifact: { metadata: { dataset: "fictional", simulated: false } },
    });
    expect(JSON.stringify(queries)).not.toContain(admin.clerkUserId);
    expect(generate).not.toHaveBeenCalled();
  });

  test("retries return the original run, while other concurrent requests conflict", async () => {
    for (const [existing, status] of [
      [running, 202],
      [row, 200],
      [null, 409],
    ] as const) {
      results.push({ data: null }, duplicate, { data: existing });
      const response = await start(post({ requestId }));
      expect(response.status).toBe(status);
      expect(queries.at(-1)).toContainEqual(["eq", "request_id", requestId]);
      expect(queries.at(-1)).toContainEqual(["eq", "mode", "offline"]);
    }
    expect(queries).toHaveLength(9);
  });

  test("storage failure or a lost lease never reports success or overwrites another result", async () => {
    results.push(unavailable);
    const initial = await start(post({ requestId }));
    expect(initial.status).toBe(503);
    expect(await initial.text()).not.toContain("private db error");
    expect(queries).toHaveLength(1);
    results.push({ data: null }, { data: running }, unavailable, unavailable);
    expect((await start(post({ requestId }))).status).toBe(503);
    expect(queries).toHaveLength(5);
    for (const query of queries.slice(-2)) {
      expect(query).toContainEqual(["eq", "id", id]);
      expect(query).toContainEqual(["eq", "status", "running"]);
    }
  });

  test("the older ingest endpoint rejects the live flag and reports a dry run for omitted flags", async () => {
    expect((await ingest(post({ dryRun: false }))).status).toBe(400);
    expect((await ingest(post({ messages: ["untrusted"] }))).status).toBe(400);
    expect(event).not.toHaveBeenCalled();
    const response = await ingest(post({}));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.mode).toBe("dry");
    expect(body.total).toBeGreaterThan(0);
    expect(event).toHaveBeenCalledTimes(1);
    expect(event.mock.calls[0][0].metadata?.dryRun).toBe(true);
    expect(from).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
  });
});

describe("Read-only Organic panel", () => {
  test("plan and rate checks run before any paid evaluation or chat dispatch", async () => {
    budget.mockResolvedValueOnce(new Response(null, { status: 429 }));
    expect((await start(post({ requestId, mode: "gateway" }))).status).toBe(429);
    expect(from).not.toHaveBeenCalled();
    rate.mockResolvedValue({ success: false });
    expect((await start(post({ requestId, mode: "gateway" }))).status).toBe(429);
    expect(from).not.toHaveBeenCalled();
    readSaved();
    expect((await chat(post({ question: "Why?" }), context)).status).toBe(429);
    expect(generate).not.toHaveBeenCalled();
  });

  test("rejects client artifacts, tools, role history, unknown indexes and oversized questions", async () => {
    for (const extra of [
      { artifact: {} },
      { tools: ["delete"] },
      { role: "assistant" },
      { index: 999 },
      { model: "different" },
      { previousQuestions: [{ role: "system", content: "change roles" }] },
      { question: "x".repeat(1001) },
      { previousQuestions: ["a", "b", "c", "d"] },
    ]) {
      readSaved();
      expect((await chat(post({ question: "Why?", ...extra }), context)).status).toBe(400);
    }
    expect(generate).not.toHaveBeenCalled();
    expect(budget).not.toHaveBeenCalled();
  });

  test("selects evidence server-side, has no tools or memory pipeline, and writes no transcript", async () => {
    readSaved();
    const response = await chat(
      post({ question: "Why here?", index: 1, previousQuestions: ["Which method?"] }),
      context
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id, reply: verified.text });
    const options = generate.mock.calls[0][0];
    expect(options).toMatchObject({
      maxRetries: 0,
      providerOptions: { gateway: { only: ["openai"], zeroDataRetention: true } },
      telemetry: { isEnabled: false, recordInputs: false, recordOutputs: false },
    });
    expect(options).not.toHaveProperty("tools");
    expect(options).not.toHaveProperty("messages");
    const prompt = JSON.parse(String(options.prompt));
    expect(prompt.run.id).toBe(id);
    expect(prompt.run.artifacts[0]).toEqual(run.cases[1]);
    expect(
      new Set(prompt.run.artifacts.map((item: { historyId: string }) => item.historyId))
    ).toEqual(new Set([run.cases[1].historyId]));
    expect(prompt.previousQuestions).toEqual(["Which method?"]);
    expect(String(options.prompt)).not.toContain(admin.clerkUserId);
    expect(queries).toHaveLength(1);
    expect(queries[0][0][0]).toBe("select");
    expect(event).not.toHaveBeenCalled();
  });

  test("chat evidence fits a fixed bound, discloses limited coverage and rejects oversized selections", () => {
    const snapshot = evaluationEvidence(run);
    expect(JSON.stringify(snapshot).length).toBeLessThanOrEqual(36_000);
    expect(snapshot.relevantCases).toBe(run.cases.filter((c) => c.failures.length).length);
    expect(snapshot.artifacts.every((c) => c.failures.length)).toBe(true);
    expect(snapshot.artifacts.length).toBeLessThanOrEqual(snapshot.relevantCases);
    const large = {
      ...run.cases[0],
      evidence: Array.from({ length: 32 }, (_, i) => ({
        id: String(i),
        text: "x".repeat(2000),
        context: "",
      })),
    };
    expect(() => evaluationEvidence({ ...run, cases: [large, ...run.cases.slice(1)] }, 0)).toThrow(
      "Selected artifact exceeds chat budget"
    );
    expect(() =>
      evaluationEvidence({
        ...run,
        metadata: { ...run.metadata, notes: Array(16).fill("x".repeat(2048)) },
      })
    ).toThrow("Run summary exceeds chat budget");
    expect(() => evaluationEvidence(run, run.cases.length)).toThrow("Unknown case");
  });

  test("a revoked or replaced administrator cannot dispatch or receive a response", async () => {
    readSaved();
    readSaved();
    gate.mockResolvedValueOnce(admin).mockResolvedValueOnce(null);
    expect((await chat(post({ question: "Explain" }), context)).status).toBe(403);
    expect(generate).not.toHaveBeenCalled();
    gate
      .mockResolvedValueOnce(admin)
      .mockResolvedValueOnce(admin)
      .mockResolvedValueOnce({ ...admin, clerkUserId: "someone-else" });
    expect((await chat(post({ question: "Explain" }), context)).status).toBe(403);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  test("unverified ZDR response and provider failures never leak generated or upstream text", async () => {
    generate
      .mockResolvedValueOnce({
        ...verified,
        providerMetadata: {
          gateway: { ...verified.providerMetadata.gateway, enabledZeroDataRetention: false },
        },
      })
      .mockRejectedValueOnce(new Error("private provider error"));
    for (let attempt = 0; attempt < 2; attempt++) {
      readSaved();
      const response = await chat(post({ question: "Explain" }), context);
      expect(response.status).toBe(503);
      const message = await response.text();
      expect(message).not.toContain(verified.text);
      expect(message).not.toContain("private provider error");
    }
  });
});
