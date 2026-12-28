import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import * as clerk from "@clerk/nextjs/server";
import { createClient } from "@supabase/supabase-js";
import { asSchema, tool, type ToolSet } from "ai";
import { z } from "zod";

import { mockModulePreservingReal } from "../helpers/module-mock";
import { sharedRatelimitLimit } from "../helpers/rate-limit-upstash";
import { createMemoryErgonRepo } from "../helpers/ergon-memory-repo";
import { GET, PUT } from "@/app/api/profile/agent-bug-reports/route";
import { canReportOrganicBug } from "@/data/supabase/agent-bug-reports";
import { APP_VERSION } from "@/lib/app-version";
import { bugReportingEnabled, submitBugReport } from "@/lib/bug-reports/intake";
import { setErgonConnectionRepoForTests } from "@/lib/connectors/ergon-connection-repo";
import { compileChatTools } from "@/lib/llm/compile-chat-tools";
import { withOrganicBugReporting } from "@/lib/llm/organic-bug-tool";
import { LEDGER_UNAVAILABLE } from "@/lib/llm/subagents/research/ledger";
import { prepareWorkerTools } from "@/lib/llm/subagents/worker/prepare-input";
import { DEFAULT_ERGON_BASE_URL } from "@/lib/schemas/ergon-connection";
import { redis } from "@/lib/redis/redis";
import * as supabase from "@/lib/supabase/server";
import { supabaseAdmin } from "@/lib/supabase/supabase-admin";

const TOKEN = "ebg_" + "a".repeat(43);
const PRIVATE = "synthetic-sensitive-text";
const OWNER = "profile-one";
const OTHER = "profile-two";
const input = { operation: "make_mermaid_diagram", impact: "partial" } as const;
const context = { sbUserId: OWNER, experience: "aion", mode: "queued" } as const;
const evidence = { failure: "invalid_result", occurrences: 1 } as const;
const options = { toolCallId: "private-call-id", messages: [] };

let signedIn: string | null;
const admins = new Set<string>();
const choices = new Map<string, boolean>();
const queries: URL[] = [];
let unavailable: boolean;
let restore: Array<() => void>;
let send: ReturnType<typeof spyOn<typeof globalThis, "fetch">>;

// Keep the real Supabase query builder and the admin guard. Answer only the three
// database requests used by the feature, including the joined, one-to-one access read.
const db = createClient("https://synthetic.supabase.co", "test-only", {
  global: {
    fetch: async (url, init) => {
      const request = new URL(String(url));
      const param = (name: string) => request.searchParams.get(name)?.replace(/^eq\./, "") ?? "";

      queries.push(request);
      if (request.pathname.endsWith("/admin_access")) {
        const id = param("profiles.clerk_user_id").replace(/^clerk-/, "");

        return Response.json(admins.has(id) ? [{ profile_id: id }] : []);
      }
      if (unavailable) return Response.json({ message: PRIVATE }, { status: 400 });
      if (request.pathname.endsWith("/profiles")) {
        const id = param("id");

        return Response.json([
          {
            clerk_user_id: "clerk-" + id,
            admin_access: admins.has(id) ? { profile_id: id } : null,
            agent_bug_report_consent: choices.has(id) ? { enabled: choices.get(id) } : null,
          },
        ]);
      }
      if (!request.pathname.endsWith("/agent_bug_report_consent"))
        return new Response(null, { status: 400 });
      if (init?.method === "POST") {
        const row = JSON.parse(String(init.body));

        choices.set(row.profile_id, row.enabled);
        return Response.json({ enabled: row.enabled });
      }
      const id = param("profile_id");

      return Response.json(choices.has(id) ? [{ enabled: choices.get(id) }] : []);
    },
  },
});

beforeEach(() => {
  signedIn = OWNER;
  admins.clear();
  admins.add(OWNER);
  admins.add(OTHER);
  choices.clear();
  queries.length = 0;
  unavailable = false;
  process.env.ERGON_BUG_INTAKE_TOKEN = TOKEN;
  setErgonConnectionRepoForTests(createMemoryErgonRepo());
  sharedRatelimitLimit.mockClear();
  sharedRatelimitLimit.mockResolvedValue({ success: true, remaining: 9 });
  const from = spyOn(supabaseAdmin, "from").mockImplementation(db.from.bind(db));

  send = spyOn(globalThis, "fetch").mockResolvedValue(new Response(null, { status: 204 }));
  restore = [
    () => from.mockRestore(),
    mockModulePreservingReal("@clerk/nextjs/server", clerk, {
      auth: (async () => ({
        userId: signedIn && "clerk-" + signedIn,
        sessionId: signedIn && "session-" + signedIn,
      })) as never,
    }),
    mockModulePreservingReal("@/lib/supabase/server", supabase, {
      supabaseServer: (async () => db) as never,
    }),
  ];
});

afterEach(() => {
  send.mockRestore();
  for (const reset of restore.reverse()) reset();
  setErgonConnectionRepoForTests(null);
  sharedRatelimitLimit.mockResolvedValue({ success: true, remaining: 10 });
  delete process.env.AGENT_TEST_CLERK_USER_IDS;
  delete process.env.ERGON_BUG_INTAKE_TOKEN;
});

function get(sessionId = "session-" + signedIn) {
  return GET(
    new Request("https://organic.test/api/profile/agent-bug-reports", {
      headers: { "x-organic-session-id": sessionId },
    })
  );
}

function put(body: unknown, headers: Record<string, string> = {}) {
  return PUT(
    new Request("https://organic.test/api/profile/agent-bug-reports", {
      method: "PUT",
      headers: {
        "content-type": "application/json",
        "x-organic-session-id": "session-" + signedIn,
        host: "organic.test",
        origin: "https://organic.test",
        ...headers,
      },
      body: JSON.stringify(body),
    })
  );
}

const compile = (sbUserId = OWNER) =>
  compileChatTools({
    sbUserId,
    useMemory: false,
    useSearch: false,
    experience: "arcadia",
    requestedExperience: "aion",
    executionMode: "queued",
    ergonConnection: Promise.resolve(null),
  });

function observed(execute: () => Promise<unknown>, operation: string = input.operation) {
  const tools: ToolSet = {
    [operation]: tool({ inputSchema: z.object({}), execute }),
  };
  const compiled = withOrganicBugReporting({ tools, toolInstructions: "" }, context);

  return {
    run: (signal?: AbortSignal) =>
      compiled.tools[operation].execute!({}, { ...options, abortSignal: signal }),
    report: (value: unknown = { ...input, operation }, signal?: AbortSignal) =>
      compiled.tools.report_organic_bug.execute!(value, { ...options, abortSignal: signal }),
  };
}

describe("agent bug reporting preference", () => {
  test("absent is off, per-account opt-in and opt-out persist independently", async () => {
    const initial = await get();

    expect(initial.headers.get("cache-control")).toBe("private, no-store");
    expect(await initial.json()).toEqual({ enabled: false, configured: true });
    expect(await (await put({ enabled: true })).json()).toEqual({
      enabled: true,
      configured: true,
    });
    expect(await canReportOrganicBug(OWNER)).toBe(true);
    const access = queries.at(-1)!.searchParams;

    expect(access.get("select")).toContain("admin_access!inner(profile_id)");
    expect(access.get("select")).toContain("agent_bug_report_consent!inner(enabled)");
    expect(access.get("agent_bug_report_consent.enabled")).toBe("eq.true");
    signedIn = OTHER;
    expect(await (await get()).json()).toEqual({ enabled: false, configured: true });
    expect(await canReportOrganicBug(OTHER)).toBe(false);
    expect((await put({ enabled: true })).status).toBe(200);
    expect((await put({ enabled: false })).status).toBe(200);
    expect(await canReportOrganicBug(OTHER)).toBe(false);
    expect(await canReportOrganicBug(OWNER)).toBe(true);
    expect(send).not.toHaveBeenCalled();
  });

  test("rejects anonymous, lab-only and agent-test identities even with stale consent", async () => {
    choices.set(OWNER, true);
    signedIn = null;
    expect((await get()).status).toBe(403);
    expect((await put({ enabled: true })).status).toBe(403);
    signedIn = OWNER;
    admins.delete(OWNER);
    expect((await get()).status).toBe(403);
    expect((await put({ enabled: true })).status).toBe(403);
    expect(await bugReportingEnabled(OWNER)).toBe(false);
    admins.add(OWNER);
    process.env.AGENT_TEST_CLERK_USER_IDS = "clerk-" + OWNER;
    expect((await get()).status).toBe(403);
    expect((await put({ enabled: true })).status).toBe(403);
    expect(await bugReportingEnabled(OWNER)).toBe(false);
    expect(await bugReportingEnabled("")).toBe(false);
  });

  test("a stale settings tab cannot read or change a different admin's preference", async () => {
    const oldSession = "session-" + OWNER;

    expect((await get(oldSession)).status).toBe(200);
    signedIn = OTHER;
    for (const session of [oldSession, ""]) {
      expect((await get(session)).status).toBe(403);
      expect((await put({ enabled: true }, { "x-organic-session-id": session })).status).toBe(403);
    }
    expect(
      (await GET(new Request("https://organic.test/api/profile/agent-bug-reports"))).status
    ).toBe(403);
    expect(choices.size).toBe(0);
    expect((await put({ enabled: true })).status).toBe(200);
    expect([...choices]).toEqual([[OTHER, true]]);
  });

  test("rejects cross-site changes, profile overrides and coercion", async () => {
    expect((await put({ enabled: true }, { origin: "https://elsewhere.test" })).status).toBe(403);
    expect((await put({ enabled: true }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    for (const body of [null, true, {}, { enabled: "yes" }, { enabled: true, profile_id: OTHER }])
      expect((await put(body)).status).toBe(400);
    expect(choices.size).toBe(0);
  });

  test("unconfigured deployments skip all reporting reads and still permit opt-out", async () => {
    choices.set(OWNER, true);
    for (const key of ["", "ordinary-personal-token", "ebg_short"]) {
      process.env.ERGON_BUG_INTAKE_TOKEN = key;
      expect(await bugReportingEnabled(OWNER)).toBe(false);
    }
    expect(queries).toHaveLength(0);
    expect(await (await get()).json()).toEqual({ enabled: true, configured: false });
    expect((await put({ enabled: true })).status).toBe(503);
    expect((await put({ enabled: false })).status).toBe(200);
    expect(choices.get(OWNER)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  test("a failed database read is unknown in settings and suppresses the tool", async () => {
    unavailable = true;
    expect(await (await get()).json()).toEqual({ enabled: null, configured: true });
    expect((await put({ enabled: true })).status).toBe(503);
    expect((await compile()).tools).not.toHaveProperty("report_organic_bug");
    expect(send).not.toHaveBeenCalled();
  });
});

describe("agent bug reporting tool", () => {
  beforeEach(() => {
    choices.set(OWNER, true);
  });

  test("available to an opted-in queued turn and worker without a personal Ergon connection", async () => {
    const { tools, toolInstructions } = await compile();

    expect(tools).toHaveProperty("report_organic_bug");
    expect(Object.keys(tools).some((name) => name.startsWith("ergon_"))).toBe(false);
    expect(toolInstructions).toContain("report_organic_bug");
    const schema = await asSchema((tools as ToolSet).report_organic_bug.inputSchema).jsonSchema;

    expect(Object.keys(schema.properties ?? {}).sort()).toEqual(["impact", "operation"]);
    expect(schema.additionalProperties).toBe(false);
    expect(JSON.stringify([schema, toolInstructions])).not.toContain(TOKEN);
    expect((await compile(OTHER)).tools).not.toHaveProperty("report_organic_bug");
    const worker = await prepareWorkerTools({
      sbUserId: OWNER,
      model: "anthropic/claude-sonnet-4.6",
      system: "Synthetic",
      messages: [],
      chatId: "test-thread",
      initialMessageCount: 1,
    });

    expect(worker.tools).toHaveProperty("report_organic_bug");
    expect(worker.tools).not.toHaveProperty("report_display_issue");
    expect(worker.instructions).not.toContain("report_display_issue");
    expect(worker.instructions).toContain("report_organic_bug");
    expect(worker.toolSchemaText).not.toContain(TOKEN);
    expect(send).not.toHaveBeenCalled();
  });

  test("accepts only current, observed failures and emits one bounded envelope for parallel calls", async () => {
    const output = { success: true, validationError: PRIVATE, diagram: PRIVATE };
    const turn = observed(async () => output);

    expect(await turn.report()).toEqual({ sent: false });
    expect(await turn.run()).toBe(output);
    await turn.run();
    expect(await observed(async () => output).report()).toEqual({ sent: false });
    for (const bad of [
      { ...input, evidence },
      { ...input, text: PRIVATE },
      { ...input, project: "OTHER" },
      { ...input, operation: "manage_tasks" },
      { ...input, impact: PRIVATE },
    ])
      expect(await turn.report(bad)).toEqual({ sent: false });
    expect(send).not.toHaveBeenCalled();
    expect(await Promise.all([turn.report(), turn.report()])).toEqual([
      { sent: true },
      { sent: false },
    ]);
    expect(sharedRatelimitLimit).toHaveBeenCalledWith(OWNER);
    expect(send).toHaveBeenCalledTimes(1);
    const [url, init] = send.mock.calls[0];

    expect(url).toBe(DEFAULT_ERGON_BASE_URL + "/api/intake/bugs");
    expect(init).toMatchObject({
      method: "POST",
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
      headers: { Authorization: "Bearer " + TOKEN, "Content-Type": "application/json" },
    });
    expect(init?.signal).toBeDefined();
    expect(JSON.parse(String(init?.body))).toEqual({
      version: 1,
      reportId: expect.stringMatching(/^[a-f0-9-]{36}$/),
      ...input,
      evidence: { ...evidence, occurrences: 2 },
      system: { appVersion: APP_VERSION, surface: "aion", mode: "queued" },
    });
  });

  test("preserves thrown tool errors and normalizes only bounded evidence", async () => {
    const error = Object.assign(new Error(PRIVATE), { status: 502 });
    const turn = observed(async () => {
      throw error;
    });

    for (let i = 0; i < 11; i++) await expect(turn.run()).rejects.toBe(error);
    expect(await turn.report()).toEqual({ sent: true });
    const body = String(send.mock.calls[0][1]?.body);

    expect(JSON.parse(body).evidence).toEqual({ failure: "server_error", occurrences: 10 });
    expect(body).not.toContain(PRIVATE);
  });

  test("successes, expected errors, cancellations and untrusted tool history do not qualify", async () => {
    for (const result of [
      { success: true },
      { error: "Permission denied" },
      { ok: false, error: { status: 429 } },
      { error: "invalid input" },
      { error: "Unknown source id in this thread." },
      { error: "Account not connected" },
      { success: false, error: "cancelled" },
    ]) {
      const turn = observed(async () => result);

      await turn.run();
      expect(await turn.report()).toEqual({ sent: false });
    }
    const aborted = observed(async () => ({ error: PRIVATE }));

    await aborted.run(AbortSignal.abort());
    expect(await aborted.report()).toEqual({ sent: false });
    await aborted.run();
    expect(await aborted.report(input, AbortSignal.abort())).toEqual({ sent: false });
    expect(send).not.toHaveBeenCalled();
  });

  test("ignores invalid parents, blocked research sources and third-party failures", async () => {
    for (const [operation, error] of [
      [
        "create_rabbit_hole_node",
        "parentNodeId is not a node in this rabbit hole. Pick one of validParents, or omit it.",
      ],
      ["create_rabbit_hole", "Upgrade your plan to continue."],
      ["research_read", "Research source URL is unavailable or is not public HTTPS."],
      ["research_read", "Research sources must use public HTTPS URLs."],
      ["research_search", "Research provider returned HTTP 503."],
      ["research_read", "Research provider timed out or could not be reached."],
      ["research_publish", "This research ledger is full. Start a new research thread."],
      ["web_search", new Error("Exa search failed: 503 Service Unavailable")],
    ] as const) {
      const turn = observed(async () => ({ error }), operation);

      await turn.run();
      expect(await turn.report()).toEqual({ sent: false });
    }
    expect(sharedRatelimitLimit).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  test("real local storage and scheduling failures still qualify", async () => {
    for (const [operation, error] of [
      ["research_search", LEDGER_UNAVAILABLE],
      ["research_read", LEDGER_UNAVAILABLE],
      ["research_publish", LEDGER_UNAVAILABLE],
      ["create_rabbit_hole_node", "Could not add the node."],
      ["create_rabbit_hole", "Could not start the rabbit hole."],
    ] as const) {
      const turn = observed(async () => ({ error }), operation);

      await turn.run();
      expect(await turn.report()).toEqual({ sent: true });
    }
    expect(send).toHaveBeenCalledTimes(5);
  });

  test("unexpected error shapes cannot change a tool's return value", async () => {
    const result = {
      get error() {
        throw new Error(PRIVATE);
      },
    };
    const turn = observed(async () => result);

    expect(await turn.run()).toBe(result);
    expect(await turn.report()).toEqual({ sent: false });
    expect(send).not.toHaveBeenCalled();
  });

  test("rechecks after tool creation for opt-out, revocation, key removal and storage outage", async () => {
    for (const change of [
      () => choices.set(OWNER, false),
      () => admins.delete(OWNER),
      () => {
        delete process.env.ERGON_BUG_INTAKE_TOKEN;
      },
      () => {
        unavailable = true;
      },
    ]) {
      choices.set(OWNER, true);
      admins.add(OWNER);
      process.env.ERGON_BUG_INTAKE_TOKEN = TOKEN;
      const turn = observed(async () => ({ error: PRIVATE }));

      await turn.run();
      change();
      expect(await turn.report()).toEqual({ sent: false });
    }
    expect(send).not.toHaveBeenCalled();
  });

  test("rejects malformed evidence, rate limits and timeout admissions before sending", async () => {
    expect(await submitBugReport(context, { ...input, operation: "web_search" }, evidence)).toBe(
      false
    );
    expect(await submitBugReport(context, input, { ...evidence, occurrences: 11 })).toBe(false);
    expect(await submitBugReport(context, input, { ...evidence, text: PRIVATE } as never)).toBe(
      false
    );
    expect(sharedRatelimitLimit).not.toHaveBeenCalled();
    sharedRatelimitLimit.mockResolvedValueOnce({ success: false, remaining: 0 });
    expect(await submitBugReport(context, input, evidence)).toBe(false);
    sharedRatelimitLimit.mockResolvedValueOnce({
      success: true,
      remaining: 1,
      reason: "timeout",
    } as never);
    expect(await submitBugReport(context, input, evidence)).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });

  test("never exposes remote details, follows a redirect, or retries an uncertain write", async () => {
    for (const status of [200, 302, 401, 429, 503, 0]) {
      if (status) send.mockResolvedValueOnce(new Response(PRIVATE, { status }));
      else send.mockRejectedValueOnce(new DOMException(PRIVATE, "TimeoutError"));
      const turn = observed(async () => ({ error: PRIVATE }));

      await turn.run();
      expect(await turn.report()).toEqual({ sent: false });
      expect(await turn.report()).toEqual({ sent: false });
    }
    expect(send).toHaveBeenCalledTimes(6);
  });
});

describe("display issues the user points out", () => {
  const issue = {
    component: "diagram",
    symptom: "missing_content",
    trigger: "on_select",
    impact: "partial",
  } as const;
  const claims = new Map<string, unknown>();
  let storeDown: boolean;
  const store = {
    set: async (key: string, value: unknown, config?: { nx?: boolean; ex?: number }) => {
      if (storeDown) throw new Error(PRIVATE);
      if (config?.nx && claims.has(key)) return null;
      expect(config?.ex).toBeGreaterThan(0);
      claims.set(key, value);

      return "OK";
    },
    get: async (key: string) => claims.get(key) ?? null,
    del: async (key: string) => Number(claims.delete(key)),
  };

  beforeEach(() => {
    choices.set(OWNER, true);
    claims.clear();
    storeDown = false;
    Object.assign(redis, store);
  });
  afterEach(() => {
    for (const name of Object.keys(store)) Reflect.deleteProperty(redis, name);
  });

  /** A new message compiles its tools again, so nothing in memory carries over. */
  function turn(result?: unknown, sbUserId = OWNER) {
    const { tools } = withOrganicBugReporting(
      {
        tools: {
          make_mermaid_diagram: tool({ inputSchema: z.object({}), execute: async () => result }),
        },
        toolInstructions: "",
      },
      { ...context, sbUserId }
    );

    return {
      draw: () => tools.make_mermaid_diagram.execute!({}, options),
      report: (value: unknown = issue, signal?: AbortSignal) =>
        tools.report_display_issue.execute!(value, { ...options, abortSignal: signal }),
    };
  }
  const body = (call = 0) => JSON.parse(String(send.mock.calls[call][1]?.body));

  test("reports a glitch beside a tool that succeeded, without claiming a failure", async () => {
    const current = turn({ success: true, diagram: PRIVATE });

    await current.draw();
    expect(await current.report()).toEqual({ status: "sent" });
    expect(body()).toEqual({
      ...issue,
      version: 3,
      kind: "display_issue",
      reportId: expect.stringMatching(/^[a-f0-9-]{36}$/),
      evidence: { source: "user_observation", toolOutcome: "completed" },
      system: { appVersion: APP_VERSION, surface: "aion", mode: "queued" },
    });
    expect(String([...claims.keys()])).not.toContain(PRIVATE);
  });

  test("states only what the server saw the tool do in this message", async () => {
    for (const [result, toolOutcome] of [
      [{ success: true, validationError: PRIVATE }, "failed"],
      [{ error: "Permission denied" }, "not_observed"],
    ] as const) {
      claims.clear();
      const current = turn(result);

      await current.draw();
      await current.report();
      expect(body(send.mock.calls.length - 1).evidence.toolOutcome).toBe(toolOutcome);
    }
    claims.clear();
    // The user usually points it out in a later message, when no tool has run.
    await turn().report();
    expect(body(2).evidence.toolOutcome).toBe("not_observed");
  });

  test("files the same issue once, in one message and across later ones", async () => {
    const current = turn();

    expect(await Promise.all([current.report(), current.report()])).toEqual([
      { status: "sent" },
      { status: "not_sent" },
    ]);
    expect(await turn().report({ ...issue, trigger: "unknown" })).toEqual({
      status: "already_sent",
    });
    expect(send).toHaveBeenCalledTimes(1);
    expect(await turn().report({ ...issue, symptom: "stuck_loading" })).toEqual({ status: "sent" });
    choices.set(OTHER, true);
    expect(await turn(undefined, OTHER).report()).toEqual({ status: "sent" });
  });

  test("a refused report can be tried again, an unconfirmed one is never sent twice", async () => {
    send.mockResolvedValueOnce(new Response(PRIVATE, { status: 400 }));
    expect(await turn().report()).toEqual({ status: "not_sent" });
    expect(await turn().report()).toEqual({ status: "sent" });

    claims.clear();
    send.mockRejectedValueOnce(new DOMException(PRIVATE, "TimeoutError"));
    expect(await turn().report()).toEqual({ status: "unconfirmed" });
    expect(await turn().report()).toEqual({ status: "unconfirmed" });
    claims.clear();
    send.mockResolvedValueOnce(new Response(PRIVATE, { status: 503 }));
    expect(await turn().report()).toEqual({ status: "unconfirmed" });
    expect(send).toHaveBeenCalledTimes(4);
  });

  test("sends nothing without consent, access, a valid choice or the repeat check", async () => {
    for (const bad of [
      { ...issue, note: PRIVATE },
      { ...issue, symptom: PRIVATE },
      { ...issue, toolOutcome: "failed" },
      { component: "diagram" },
    ])
      expect(await turn().report(bad)).toEqual({ status: "not_sent" });
    expect(await turn().report(issue, AbortSignal.abort())).toEqual({ status: "not_sent" });
    storeDown = true;
    expect(await turn().report()).toEqual({ status: "not_sent" });
    storeDown = false;
    choices.set(OWNER, false);
    expect(await turn().report()).toEqual({ status: "not_sent" });
    choices.set(OWNER, true);
    admins.delete(OWNER);
    expect(await turn().report()).toEqual({ status: "not_sent" });
    expect(send).not.toHaveBeenCalled();
    expect(claims.size).toBe(0);
  });
});
