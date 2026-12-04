import { expect, test } from "bun:test";
import { isToolUIPart, type UIMessage } from "ai";

import { callErgonMcpTool } from "@/lib/llm/ergon-mcp-client";
import { CHAT_MODEL, createArcadiaFixture } from "./arcadia-fixture";
import {
  DISSECTION_TITLE,
  DISSECTION_UPDATE,
  ERGON_REVISION,
  openErgon,
  readIssueList,
  readIssueSummary,
  ROUTING_UPDATE,
  seedIssues,
} from "./ergon-instance";
import { blockedFetches, ERGON_ORIGIN, MCP_URL } from "./preload";
import {
  callIds,
  FIRST_QUESTION,
  FOLLOW_UP,
  measureJson,
  priorIds,
  toolResults,
} from "./scripted-model";

async function listIssues(token: string) {
  return readIssueList(
    await callErgonMcpTool({
      config: { mcpUrl: MCP_URL, token },
      name: "list_issues",
      input: {},
      fetch: globalThis.fetch,
    })
  );
}

test("uses Ergon's authenticated HTTP/MCP app and resets its state and credentials", async () => {
  const first = await openErgon();
  try {
    const issue = await first.saveIssue({
      title: "Synthetic transport probe",
      description: "Fixture only",
    });
    expect(await listIssues(first.readToken)).toMatchObject([{ id: issue.id, title: issue.title }]);
    const requests = first.exchanges.filter(({ method }) => method !== "GET");
    expect(requests.map(({ method, name, status }) => [method, name, status])).toEqual([
      ["initialize", undefined, 200],
      ["notifications/initialized", undefined, 202],
      ["tools/call", "save_issue", 200],
      ["initialize", undefined, 200],
      ["notifications/initialized", undefined, 202],
      ["tools/call", "list_issues", 200],
    ]);
    const probes = first.exchanges.filter(({ method }) => method === "GET");
    expect(probes.length).toBeGreaterThan(0);
    expect(probes.every(({ status }) => status === 405)).toBe(true);
    expect(
      await callErgonMcpTool({
        config: { mcpUrl: MCP_URL, token: first.readToken },
        name: "save_issue",
        input: { title: "Read-only token must not create an issue" },
        fetch: globalThis.fetch,
      })
    ).toMatchObject({ error: expect.stringContaining('lacks the "write" scope') });
    await expect(fetch("https://outside.eval.invalid/mcp", { method: "POST" })).rejects.toThrow(
      "blocks external fetches"
    );
  } finally {
    first.close();
  }

  await expect(listIssues(first.readToken)).rejects.toThrow("blocks external fetches");
  const reset = await openErgon();
  try {
    await expect(listIssues(first.readToken)).rejects.toThrow(/401|unauthorized/i);
    expect(reset.exchanges[0]?.status).toBe(401);
    expect(await listIssues(reset.readToken)).toEqual([]);
  } finally {
    reset.close();
  }
});

function compactAssistant(message: UIMessage): UIMessage {
  return {
    ...message,
    parts: message.parts.map((part) => {
      if (
        !isToolUIPart(part) ||
        part.state !== "output-available" ||
        !priorIds.has(part.toolCallId)
      ) {
        return part;
      }
      const output =
        part.toolCallId === callIds.routingDetail
          ? readIssueSummary(part.output)
          : { issues: readIssueList(part.output) };

      return { ...part, output };
    }),
  };
}

function answer(message: UIMessage) {
  return message.parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
}

type ArcadiaFixture = Awaited<ReturnType<typeof createArcadiaFixture>>;
type EvalTurn = Awaited<ReturnType<ArcadiaFixture["send"]>>;
type ModelRequest = EvalTurn["steps"][number]["request"];
type Exchange = Awaited<ReturnType<typeof openErgon>>["exchanges"][number];

function priorOutputs(request: ModelRequest) {
  return toolResults(request.prompt)
    .filter((result) => priorIds.has(result.toolCallId))
    .map((result) => result.output);
}

function withoutPriorOutputs(request: ModelRequest) {
  const copy = structuredClone(request);
  for (const part of toolResults(copy.prompt)) {
    if (priorIds.has(part.toolCallId)) part.output = { type: "text", value: "[prior result]" };
  }

  return copy;
}

function reportTurn(turn: EvalTurn, exchanges: Exchange[], followUp = false) {
  const steps = turn.steps.map(({ request, estimatedOutputTokens, mcpRequestsBeforeStep }) => ({
    input: measureJson({ prompt: request.prompt, tools: request.tools }),
    priorErgonOutputs: followUp
      ? measureJson(priorOutputs(request))
      : { bytes: 0, estimatedTokens: 0 },
    estimatedOutputTokens,
    cacheReadTokens: null,
    gatewayBilledUsd: null,
    mcpRequestsBeforeStep,
  }));
  const results = toolResults(turn.steps.at(-1)!.request.prompt);

  return {
    modelRequests: steps.length,
    mcpHttpRequests: exchanges.length,
    ergonResults: exchanges.filter(({ method }) => method === "tools/call"),
    modelErgonOutputs: Object.fromEntries(
      results.map((part) => [part.toolCallId, measureJson(part.output)])
    ),
    steps,
  };
}

test("compares full replay with compact carry-forward on Arcadia's first follow-up model request", async () => {
  const blockedBefore = blockedFetches.length;
  const ergon = await openErgon();
  try {
    const { routing, distractors } = await seedIssues(ergon);
    const arcadia = await createArcadiaFixture(ergon.readToken);
    try {
      async function send(text: string, history: UIMessage[]) {
        const start = ergon.exchanges.length;
        const turn = await arcadia.send(text, history, () => ergon.exchanges.length - start);
        return { turn, exchanges: ergon.exchanges.slice(start) };
      }

      const first = await send(FIRST_QUESTION, []);
      const savedFirstTurn = [first.turn.user, first.turn.assistant];
      const firstAnswer = answer(first.turn.assistant);
      expect(routing.id).toBe("EVAL-1");
      expect(firstAnswer).toContain(routing.id);
      expect(firstAnswer).toContain("Message Dissection is still unresolved");
      expect(
        first.exchanges.filter(({ method }) => method === "tools/call").map(({ name }) => name)
      ).toEqual(["list_issues", "get_issue", "list_issues"]);
      expect(
        first.exchanges.find(({ name }) => name === "list_issues")!.responseBytes
      ).toBeGreaterThan(25_000);

      const updated = await ergon.saveIssue({
        id: routing.id,
        state: "In Review",
        description: ROUTING_UPDATE,
      });
      const created = await ergon.saveIssue({
        title: DISSECTION_TITLE,
        description: DISSECTION_UPDATE,
        state: "Backlog",
      });
      expect(updated.status).toBe("In Review");
      expect(created.status).toBe("Backlog");
      const baseline = await send(FOLLOW_UP, savedFirstTurn);
      const compact = await send(FOLLOW_UP, [
        first.turn.user,
        compactAssistant(first.turn.assistant),
      ]);
      const baselineRequest = baseline.turn.steps[0]!.request;
      const compactRequest = compact.turn.steps[0]!.request;
      const savedResults = first.turn.assistant.parts
        .filter((part) => isToolUIPart(part) && part.state === "output-available")
        .map((part) => part.output);
      expect(savedResults).toHaveLength(3);
      expect<unknown[]>(priorOutputs(baselineRequest)).toEqual(
        savedResults.map((value) => ({ type: "json", value }))
      );

      expect(priorOutputs(compactRequest)).toHaveLength(3);
      expect(withoutPriorOutputs(compactRequest)).toEqual(withoutPriorOutputs(baselineRequest));
      expect(baseline.turn.steps).toHaveLength(4);
      expect(compact.turn.steps).toHaveLength(4);
      expect(baseline.turn.steps[0]!.mcpRequestsBeforeStep).toBe(0);
      expect(compact.turn.steps[0]!.mcpRequestsBeforeStep).toBe(0);
      expect(compact.exchanges.length).toBe(baseline.exchanges.length);
      expect(compact.exchanges.filter(({ method }) => method === "tools/call")).toEqual(
        baseline.exchanges.filter(({ method }) => method === "tools/call")
      );
      expect(
        baseline.exchanges.filter(({ method }) => method === "tools/call").map(({ name }) => name)
      ).toEqual(["get_issue", "list_issues", "get_issue"]);

      for (const [index, step] of baseline.turn.steps.entries()) {
        expect(withoutPriorOutputs(compact.turn.steps[index]!.request)).toEqual(
          withoutPriorOutputs(step.request)
        );
      }

      const reply = answer(baseline.turn.assistant);
      expect(answer(compact.turn.assistant)).toBe(reply);
      expect(reply.match(/\bEVAL-\d+\b(?=\])/g)).toEqual([updated.id, created.id]);
      for (const ticket of [updated, created]) {
        expect(reply).toContain(
          `[${ticket.id}](${ERGON_ORIGIN}${ticket.url}) ${ticket.title} is ${ticket.status}. ${ticket.description}`
        );
      }
      for (const distractor of distractors) {
        expect(reply).not.toContain(distractor.id);
        expect(reply).not.toContain(distractor.title);
      }
      expect(blockedFetches.slice(blockedBefore)).toEqual([]);

      const firstTurn = reportTurn(first.turn, first.exchanges);
      const baselineReplay = reportTurn(baseline.turn, baseline.exchanges, true);
      const compactReplay = reportTurn(compact.turn, compact.exchanges, true);
      const before = baselineReplay.steps[0]!;
      const after = compactReplay.steps[0]!;
      expect(after.priorErgonOutputs.bytes).toBeLessThan(before.priorErgonOutputs.bytes / 10);
      expect(after.input.estimatedTokens).toBeLessThan(before.input.estimatedTokens);
      const report = JSON.stringify(
        {
          eval: "COA-837 Arcadia Ergon replay",
          ergonRevision: ERGON_REVISION,
          arcadiaModelConfiguration: CHAT_MODEL.id,
          executedModel: "scripted",
          scope:
            "Scripted retrieval checks saved references and live tool results. Real-model answer quality, pricing, and cache behavior are unmeasured.",
          tokenEstimate:
            "o200k_base over SDK prompt and tool schemas, and JSON-serialized tool outputs",
          firstFollowUpEstimatedInputTokensSaved:
            before.input.estimatedTokens - after.input.estimatedTokens,
          firstTurn,
          baselineReplay,
          compactReplay,
        },
        null,
        2
      );
      const reportPath = process.env.ARCADIA_ERGON_EVAL_REPORT;
      if (reportPath) await Bun.write(reportPath, `${report}\n`);
      else console.log(report);
    } finally {
      arcadia.close();
    }
  } finally {
    ergon.close();
  }
}, 20_000);
