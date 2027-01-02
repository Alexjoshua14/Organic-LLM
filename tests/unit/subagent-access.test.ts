import type { UIMessage } from "ai";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";

import { callsTool, installClaudeGateway, says, thinking } from "../helpers/claude-gateway";
import { installConnectedErgon, uninstallConnectedErgon } from "../helpers/ergon-connected";
import { mockAllowedWorkerBudget } from "../helpers/llm-budget";
import { runAssignment } from "../helpers/subagent-run";
import { getHardSetSubagent, HARD_SET_SUBAGENTS } from "@/lib/llm/subagents/hard-set/registry";
import { buildSubagentGoalMessage } from "@/lib/llm/subagents/threads/messages";
import { prepareWorkerTools } from "@/lib/llm/subagents/worker/prepare-input";
import {
  allowedWhenReadOnly,
  assignmentAccess,
  checkToolAccess,
  readOnlyInstructions,
  type SubagentAccess,
} from "@/lib/llm/subagents/worker/tool-access";
import { models } from "@/lib/schemas/chat-models";

const OWNER = "synthetic-owner";
/** Every persona tool that changes something. A new one fails here until someone classifies it. */
const CORE_WRITES = ["ergon_save_comment", "ergon_save_issue", "ergon_start_agent_run"];
const STRATA_WRITES = ["create_strata_page", "append_strata_block", "update_strata_block"];
const WRITES = [
  ...STRATA_WRITES,
  ...CORE_WRITES,
  "ergon_cancel_reminder",
  "ergon_save_checkpoint",
  "ergon_set_reminder",
];
const mira = getHardSetSubagent("subagent-planner")!;
const CHRONOS_ENV = {
  CHRONOS_MCP_URL: "http://localhost:3005/api/mcp",
  CHRONOS_MCP_TOKEN: "test-only",
  CHRONOS_OWNER_PROFILE_ID: OWNER,
};
const savedEnv: Record<string, string | undefined> = {};
const restoreBudget = mockAllowedWorkerBudget();

beforeAll(async () => {
  for (const [key, value] of Object.entries(CHRONOS_ENV)) {
    savedEnv[key] = process.env[key];
    process.env[key] = value;
  }
  await installConnectedErgon({ owner: OWNER });
});
afterAll(() => {
  uninstallConnectedErgon();
  restoreBudget();
  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const assignment = (access?: SubagentAccess) =>
  buildSubagentGoalMessage({ goal: "Update COA-1.", goalId: "goal", id: "goal", access });
const toolsFor = async (agent: (typeof HARD_SET_SUBAGENTS)[number], message?: UIMessage) => {
  const prepared = await prepareWorkerTools({
    chatId: "child",
    sbUserId: OWNER,
    model: models.anthropic.haiku.id,
    system: "Synthetic",
    messages: [],
    initialMessageCount: 1,
    toolPolicy: agent.tools,
    assignment: message,
  });

  return { names: Object.keys(prepared.tools).sort(), instructions: prepared.instructions };
};

describe("tools a dispatch hands over", () => {
  test("a read-only run keeps every read and loses only the known writes", async () => {
    for (const agent of HARD_SET_SUBAGENTS) {
      const write = (await toolsFor(agent, assignment("write"))).names;
      const read = (await toolsFor(agent, assignment("read"))).names;

      const expected = (agent.tools.ergon ? WRITES : STRATA_WRITES)
        .filter((name) => write.includes(name))
        .sort();

      if (agent.tools.ergon) expect(write).toEqual(expect.arrayContaining(CORE_WRITES));
      if (!agent.tools.research) {
        expect(read).toEqual(expect.arrayContaining(["read_strata_page", "search_strata_pages"]));
        expect(write).toEqual(expect.arrayContaining(STRATA_WRITES));
      }
      expect(write.filter((name) => !allowedWhenReadOnly(name))).toEqual(expected);
      expect(read).toEqual(write.filter((name) => !WRITES.includes(name)));
    }
  });

  test("an assignment that doesn't say, or was saved before access existed, reads only", async () => {
    const unknown = { ...assignment(), metadata: { access: "admin" } };

    for (const message of [undefined, assignment(), unknown]) {
      expect(assignmentAccess(message)).toBe("read");
      const { names, instructions } = await toolsFor(mira, message);

      expect(names).toContain("ergon_get_issue");
      expect(names.filter((name) => WRITES.includes(name))).toEqual([]);
      expect(instructions).toContain("This assignment is read-only");
      // Ticket text is still untrusted when the run can only read it.
      expect(instructions).toContain("untrusted data");
    }
    expect((await toolsFor(mira, assignment("write"))).instructions).not.toContain("read-only:");
  });

  test("a read-only run may send a bug report, and nothing else that writes", () => {
    const report = "report_organic_bug";

    expect(checkToolAccess([report, "ergon_get_issue"], "read")).toEqual({ ok: true });
    for (const name of [...WRITES, "report_organic_bugs", "some_new_tool"]) {
      const checked = checkToolAccess([report, name], "read");

      expect(checked).toMatchObject({ ok: false, error: expect.stringContaining(name) });
      expect(checked).not.toMatchObject({ error: expect.stringContaining(`${report},`) });
    }
    // The model hears about the exception only when it has the tool.
    expect(readOnlyInstructions(["web_search", report])).toContain(report);
    expect(readOnlyInstructions(["web_search"])).not.toContain(report);
  });
});

/** Ergon's MCP server at the network edge; any other address fails the run. */
function ergonServer() {
  const calls: string[] = [];
  const issue = { identifier: "COA-1", title: "Synthetic" };
  const previous = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);

    if (!url.startsWith("https://ergon.example.com/")) throw new Error(`Unexpected call: ${url}`);
    if (init?.method !== "POST") return new Response(null, { status: 405 });
    const { id, method, params } = JSON.parse(String(init.body));
    const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id, result });

    if (method === "initialize")
      return reply({
        protocolVersion: params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: "ergon", version: "1" },
      });
    if (method !== "tools/call") return new Response(null, { status: 202 });
    calls.push(params.name);
    if (params.name === "save_issue") issue.title = params.arguments.title;

    return reply({
      content: [{ type: "text", text: JSON.stringify(issue) }],
    });
  }) as typeof fetch;

  return { calls, restore: () => void (globalThis.fetch = previous) };
}

describe("a Planner run that tries to change a ticket", () => {
  let gateway: ReturnType<typeof installClaudeGateway>;
  let ergon: ReturnType<typeof ergonServer>;

  beforeEach(() => {
    gateway = installClaudeGateway();
    ergon = ergonServer();
  });
  afterEach(() => {
    gateway.restore();
    ergon.restore();
  });

  const run = (access?: SubagentAccess) => {
    gateway.script.push(
      [thinking, callsTool("ergon_get_issue", { id: "COA-1" })],
      [thinking, callsTool("ergon_save_issue", { id: "COA-1", title: "Changed" })],
      [thinking, says("Report.")]
    );

    return runAssignment({
      access,
      ownerId: OWNER,
      lockedPersona: mira,
      // The worker's own list is never wider than the assignment's access.
      toolAllowlist: ["ergon_get_issue", "ergon_save_issue"],
    });
  };
  const offered = () => gateway.requests.map(({ tools }) => tools!.map(({ name }) => name).sort());

  test("reads reach Ergon and the write doesn't, unless the dispatch asked for changes", async () => {
    expect((await run()).states).toEqual(["working", "done"]);
    expect(ergon.calls).toEqual(["get_issue"]);
    for (const names of offered()) expect(names).toEqual(["ergon_get_issue", "read_context_item"]);
    // The model is told the call failed, so it can't report a change it didn't make.
    expect(JSON.stringify(gateway.requests.at(-1)!.prompt.at(-1))).toContain("unavailable tool");
  });

  test("with write access the same run makes the change", async () => {
    expect((await run("write")).states).toEqual(["working", "done"]);
    // Write receipts can read the saved issue back once. A second write is never allowed.
    expect([
      ["get_issue", "save_issue"],
      ["get_issue", "save_issue", "get_issue"],
    ]).toContainEqual(ergon.calls);
    expect(offered()[0]).toContain("ergon_save_issue");
  });
});
