import { afterAll, afterEach, describe, expect, mock, test } from "bun:test";
import * as ai from "ai";

import * as arcadia from "@/lib/jev-stage/arcadia-host";
import * as ergon from "@/lib/llm/ergon-mcp-client";
import { emptyStageState } from "@/lib/stage/schema";
import {
  ERGON_TEST_OWNER,
  ERGON_TEST_STRANGER,
  ERGON_TEST_URL,
  installConnectedErgon,
  recordingErgonCalls,
  uninstallConnectedErgon,
} from "../helpers/ergon-connected";
import { mockModulePreservingReal } from "../helpers/module-mock";

const stream = mock((_args: { tools: ai.ToolSet; instructions: string }) => ({
  textStream: [],
  totalUsage: {},
  steps: [],
  finishReason: "stop",
}));
const ticket = { id: "DEMO-7", title: "Check the release", status: "Open" };
const { calls, callTool } = recordingErgonCalls(() => ({ issues: [ticket] }));

afterAll(
  mockModulePreservingReal("ai", ai, { streamText: stream as unknown as typeof ai.streamText })
);
afterAll(
  mockModulePreservingReal("@/lib/jev-stage/arcadia-host", arcadia, {
    ensureJevArcadiaOrchestratorThread: async () => null,
  })
);
afterAll(
  mockModulePreservingReal("@/lib/llm/ergon-mcp-client", ergon, { callErgonTool: callTool })
);
afterEach(() => {
  uninstallConnectedErgon();
  calls.length = 0;
  stream.mockClear();
});

const { streamJevRespond } = await import("@/lib/jev-stage/respond");
const { streamJevOrchestrate } = await import("@/lib/jev-stage/orchestrate");
const { searchStageErgon } = await import("@/lib/jev-stage/ergon-read");

for (const run of [streamJevRespond, streamJevOrchestrate]) {
  describe(run.name, () => {
    async function modelInput(ownerId: string) {
      await run({
        ownerId,
        clerkUserId: "test",
        state: emptyStageState(),
        message: "Find DEMO-7 in Ergon",
        onDelta: () => {},
      });

      return stream.mock.calls.at(-1)![0];
    }

    test("omits ticket search and its instructions without a readable connection", async () => {
      const repo = await installConnectedErgon({ scopes: ["agents"] });

      for (const owner of [ERGON_TEST_STRANGER, ERGON_TEST_OWNER]) {
        const { tools, instructions } = await modelInput(owner);

        expect(tools).not.toHaveProperty("search_ergon_tickets");
        expect(instructions).not.toContain("search_ergon_tickets");
      }
      repo.get = async () => {
        throw new Error("store unavailable");
      };
      expect((await modelInput(ERGON_TEST_OWNER)).tools).not.toHaveProperty("search_ergon_tickets");
      expect(calls).toHaveLength(0);
    });

    test("read and write grants both permit a bounded lookup, checked again on use", async () => {
      for (const scope of ["read", "write"] as const) {
        const repo = await installConnectedErgon({ scopes: [scope] });
        const { tools } = await modelInput(ERGON_TEST_OWNER);
        const search = tools.search_ergon_tickets.execute!;
        const input = { query: ticket.id };
        const options = { toolCallId: "test", messages: [] };

        expect(calls).toHaveLength(0);
        expect(await search(input, options)).toEqual({
          issues: [{ ...ticket, url: `${ERGON_TEST_URL}/issue/${ticket.id}` }],
        });
        expect(calls).toHaveLength(1);
        expect(calls[0]).toMatchObject({ name: "list_issues", input: { ...input, limit: 8 } });
        await repo.remove(ERGON_TEST_OWNER);
        expect(await search(input, options)).toMatchObject({
          error: expect.stringMatching(/connect ergon/i),
        });
        expect(calls).toHaveLength(1);
        calls.length = 0;
      }
    });
  });
}

test("search distinguishes a missing read grant, a disconnect and a store outage", async () => {
  const repo = await installConnectedErgon({ scopes: ["agents"] });
  const search = (owner: string) => searchStageErgon(owner, ticket.id);

  expect(await search(ERGON_TEST_OWNER)).toMatchObject({
    error: expect.stringMatching(/read access/i),
  });
  expect(await search(ERGON_TEST_STRANGER)).toMatchObject({
    error: expect.stringMatching(/^Connect Ergon/),
  });
  repo.get = async () => {
    throw new Error("store unavailable");
  };
  expect(await search(ERGON_TEST_OWNER)).toMatchObject({
    error: expect.stringMatching(/unavailable/i),
  });
  expect(calls).toHaveLength(0);
});
