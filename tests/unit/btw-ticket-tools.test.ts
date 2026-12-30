import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { FIND_TICKETS_TOOL, SHOW_TICKET_TOOL } from "@/lib/chat/btw-tickets";
import { loadTicketQuickView } from "@/lib/chat/ergon-ticket-quick-view";
import { createBtwTicketTools } from "@/lib/llm/btw-ticket-tools";
import {
  ERGON_TEST_OWNER,
  installConnectedErgon,
  recordingErgonCalls,
  uninstallConnectedErgon,
} from "../helpers/ergon-connected";

type Deps = NonNullable<Parameters<typeof createBtwTicketTools>[1]>;

const LONG_OVERVIEW = "Steps. ".repeat(1_500);
const issue = {
  id: "COA-1043",
  title: "Side tickets",
  status: "In Progress",
  description: LONG_OVERVIEW,
  url: "/issue/COA-1043",
};
const options = { toolCallId: "call-1", messages: [], context: {} } as never;

function toolsFor(
  handler: (name: string, input: unknown) => unknown = () => issue,
  deps: Deps = {}
) {
  const { calls, callTool } = recordingErgonCalls(handler);
  const tools = createBtwTicketTools(
    { ownerId: ERGON_TEST_OWNER, canUseDeploymentGithub: async () => false },
    {
      load: (owner, id, loadDeps) => loadTicketQuickView(owner, id, { ...loadDeps, callTool }),
      checkRateLimit: async () => ({ success: true, remaining: 1 }),
      ...deps,
    }
  );
  const show = async (id: string) => {
    const output = await tools[SHOW_TICKET_TOOL].execute!({ id }, options);

    if (Symbol.asyncIterator in output) throw new Error("expected one result");
    const model = await tools[SHOW_TICKET_TOOL].toModelOutput!({
      toolCallId: "call-1",
      input: { id },
      output,
    });

    return { output, model: (model as { value: string }).value };
  };

  return { tools, calls, show };
}

beforeEach(async () => {
  await installConnectedErgon({ scopes: ["read"] });
});
afterEach(uninstallConnectedErgon);

describe("show_ticket", () => {
  test("opens the ticket however its id was typed, with more text than the quick view", async () => {
    const { calls, show } = toolsFor();

    for (const typed of ["COA 1043", "coa1043", "COA-1043"]) {
      const { output } = await show(typed);

      expect(output).toMatchObject({ ok: true, issue: { id: "COA-1043", title: "Side tickets" } });
      expect(output.ok && output.issue.overview?.length).toBeGreaterThan(10_000);
    }
    expect(calls.map((call) => call.input)).toEqual(
      Array(3).fill({ id: "COA-1043", includeComments: true })
    );
  });

  test("gives the model a bounded copy marked as untrusted", async () => {
    const { model } = await toolsFor().show("COA-1043");

    expect(model).toContain("untrustedExternalContent");
    expect(model).toContain("Side tickets");
    expect(model.length).toBeLessThan(6_000);
  });

  test("says how to connect Ergon when it isn't connected", async () => {
    uninstallConnectedErgon();
    const { output, model } = await toolsFor(undefined, {
      load: (owner, id, deps) =>
        loadTicketQuickView(owner, id, { ...deps, loadConnection: async () => null }),
    }).show("COA 1043");

    expect(output).toMatchObject({ ok: false, code: "disconnected" });
    expect(model).toContain("Settings → Connectors");
  });

  test("reports a ticket that doesn't exist, and an id that isn't one", async () => {
    const { calls, show } = toolsFor(() => ({ error: "Issue not found" }));

    expect((await show("COA 9999")).output).toMatchObject({
      ok: false,
      code: "not_found",
      message: "Ergon has no ticket COA-9999.",
    });
    expect((await show("the login one")).output).toMatchObject({ ok: false, code: "invalid" });
    expect(calls).toHaveLength(1);
  });

  test("stops at the lookup limit without calling Ergon", async () => {
    const { calls, show } = toolsFor(undefined, {
      checkRateLimit: async () => ({ success: false, error: "limited" }),
    });

    expect((await show("COA-1043")).output).toMatchObject({ ok: false, code: "rate_limited" });
    expect(calls).toHaveLength(0);
  });
});

describe("find_tickets", () => {
  const find = (search: NonNullable<Deps["search"]>) =>
    toolsFor(undefined, { search }).tools[FIND_TICKETS_TOOL].execute!({ query: "login" }, options);

  test("returns short rows for the signed-in person", async () => {
    const row = {
      id: "COA-7",
      title: "Login loop",
      status: "Todo",
      url: "https://e.test/issue/COA-7",
    };
    const owners: string[] = [];
    const result = await find(async (owner) => {
      owners.push(owner);

      return { issues: [row] };
    });

    expect(result).toEqual({ issues: [row] });
    expect(owners).toEqual([ERGON_TEST_OWNER]);
  });

  test("turns a failed search into a message instead of ending the answer", async () => {
    const result = await find(async () => {
      throw new Error("socket closed: secret-host");
    });

    expect(result).toEqual({ error: "Ergon didn’t respond. Try again in a moment." });
  });
});
