/**
 * Synthetic retrieval comparison. Run before and after on the respective implementation.
 * bun scripts/eval-rabbit-hole-retrieval.ts [gateway-model-id] [--baseline-dir=path]
 * To replay COA-836's baseline, extract the old toolset into a gitignored directory:
 * mkdir -p .context/coa-836-baseline
 * git archive f2e922fc lib/llm/rabbit-hole-toolset | tar -x -C .context/coa-836-baseline
 * Pass --baseline-dir=.context/coa-836-baseline/lib/llm/rabbit-hole-toolset.
 * Set AI_GATEWAY_API_KEY for the optional same-model two-turn runs.
 */
import { gateway, stepCountIs, streamText } from "ai";
import type { ModelMessage } from "ai";
import { resolve } from "node:path";

import type { RabbitHoleToolsetDeps } from "@/lib/llm/rabbit-hole-toolset/deps";
import { rabbitHoleToolsetInstructions as currentInstructions } from "@/lib/llm/rabbit-hole-toolset/instructions";
import { createRabbitHoleReadTools as createCurrentReadTools } from "@/lib/llm/rabbit-hole-toolset/read-tools";
import { computeUsageCostUsd } from "@/lib/rate-limit/llm-cost";
import {
  EVIDENCE_CASES,
  makeRetrievalSession,
  RETRIEVAL_NODE_ID,
  RETRIEVAL_QUESTIONS,
  RETRIEVAL_SECTION_ID,
  RETRIEVAL_SESSION_ID,
} from "@/tests/fixtures/rabbit-hole-retrieval";
import type { EvidenceCase } from "@/tests/fixtures/rabbit-hole-retrieval";

const args = process.argv.slice(2);
const baselineDir = args.find((arg) => arg.startsWith("--baseline-dir="))?.split("=")[1];
const model = args.find((arg) => !arg.startsWith("--"));
const createReadTools: typeof createCurrentReadTools = baselineDir
  ? (await import(resolve(baselineDir, "read-tools.ts"))).createRabbitHoleReadTools
  : createCurrentReadTools;
const instructions: typeof currentInstructions = baselineDir
  ? (await import(resolve(baselineDir, "instructions.ts"))).rabbitHoleToolsetInstructions
  : currentInstructions;

function setup(evidence: EvidenceCase) {
  const session = makeRetrievalSession(evidence);
  const reads: { projection: string; articleBytes: number }[] = [];
  const deps: RabbitHoleToolsetDeps = {
    listSessions: async () => ({ data: [], error: null }),
    getNodeSearchRows: async () => ({ data: [], error: null }),
    getSessionOwnerId: async (id) => (id === session.sessionId ? "synthetic-owner" : null),
    getSession: async () => {
      reads.push({
        projection: "full",
        articleBytes: Object.values(session.nodesById).reduce(
          (sum, node) => sum + Buffer.byteLength(node.articleHtml ?? ""),
          0
        ),
      });
      return { data: session, error: null };
    },
    getReadSession: async (_id, projection) => {
      const node = "nodeId" in projection ? session.nodesById[projection.nodeId] : undefined;
      const articleHtml =
        projection.kind === "article" ||
        projection.kind === "outline" ||
        projection.kind === "section"
          ? node?.articleHtml
          : undefined;
      reads.push({
        projection: projection.kind,
        articleBytes: Buffer.byteLength(articleHtml ?? ""),
      });
      return {
        data: {
          ...session,
          nodesById:
            projection.kind === "map"
              ? Object.fromEntries(
                  Object.values(session.nodesById).map((item) => [
                    item.id,
                    { ...item, articleHtml: undefined },
                  ])
                )
              : node
                ? { [node.id]: { ...node, articleHtml } }
                : {},
        },
        error: null,
      };
    },
    checkSpend: async () => ({ ok: false, error: "Synthetic reads only" }),
    scheduleGeneration: async () => {},
    now: () => session.createdAt,
    newId: () => crypto.randomUUID(),
  };
  const { get_rabbit_hole, get_rabbit_hole_node, get_rabbit_hole_node_section } = createReadTools({
    sbUserId: "synthetic-owner",
    deps,
  });
  return { reads, tools: { get_rabbit_hole, get_rabbit_hole_node, get_rabbit_hole_node_section } };
}

async function scripted(evidence: EvidenceCase) {
  const { reads, tools } = setup(evidence);
  const ref = { sessionId: RETRIEVAL_SESSION_ID, nodeId: RETRIEVAL_NODE_ID };
  const options = { toolCallId: "fixture", messages: [], context: {} };
  const outputs = [
    await tools.get_rabbit_hole.execute!(
      { sessionId: ref.sessionId, detail: "high_level" },
      options
    ),
    await tools.get_rabbit_hole_node.execute!({ ...ref, detail: "high_level" }, options),
    await tools.get_rabbit_hole_node_section.execute!(
      { ...ref, sectionId: RETRIEVAL_SECTION_ID },
      options
    ),
    await tools.get_rabbit_hole_node.execute!(
      baselineDir
        ? { ...ref, detail: "detailed" }
        : { ...ref, detail: "high_level", view: "sources" },
      options
    ),
  ];
  return {
    mode: "scripted",
    evidence,
    reads,
    outputBytes: outputs.map((output) => Buffer.byteLength(JSON.stringify(output))),
    outputs,
  };
}

async function modelRun(evidence: EvidenceCase, model: string) {
  const { reads, tools } = setup(evidence);
  const messages: ModelMessage[] = [];
  const system = [
    "Answer using only the synthetic Rabbit Hole. Cite section and source references that you actually resolved. Give article assertions, captured source quotes and missing evidence their proper attribution.",
    instructions(["read"]),
  ].join("\n");
  for (const [index, question] of RETRIEVAL_QUESTIONS.entries()) {
    messages.push({
      role: "user",
      content: index === 0 ? `Session: ${RETRIEVAL_SESSION_ID}\n${question}` : question,
    });
    const started = performance.now();
    const firstRead = reads.length;
    const updates: number[] = [];
    const calls = [];
    const failures: unknown[] = [];
    const result = streamText({
      model: gateway(model),
      system,
      messages,
      tools,
      stopWhen: stepCountIs(8),
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(90_000),
    });
    for await (const part of result.fullStream) {
      if (part.type === "error") throw part.error;
      if (part.type === "tool-call") {
        calls.push({ name: part.toolName, input: part.input });
        updates.push(performance.now() - started);
      }
      if (part.type === "tool-result" || part.type === "tool-error") {
        updates.push(performance.now() - started);
        if (part.type === "tool-result") {
          const { output } = part;
          if (output && typeof output === "object" && "ok" in output && output.ok === false) {
            failures.push(output);
          }
        }
        if (part.type === "tool-error") failures.push(part.toolName);
      }
      if (part.type === "text-delta" && part.text.trim()) {
        updates.push(performance.now() - started);
      }
    }
    const elapsedMs = performance.now() - started;
    const usage = await result.totalUsage;
    const answer = await result.text;
    const events = [0, ...updates, elapsedMs];
    console.log(
      JSON.stringify({
        mode: "model",
        model,
        evidence,
        turn: index + 1,
        question,
        answer,
        finishReason: await result.finishReason,
        calls,
        failures,
        reads: reads.slice(firstRead),
        inputTokens: usage.inputTokens ?? null,
        outputTokens: usage.outputTokens ?? null,
        cachedInputTokens: usage.inputTokenDetails.cacheReadTokens ?? null,
        estimatedCostUsd: computeUsageCostUsd(model, usage),
        timeToFirstUpdateMs: updates[0] ?? null,
        longestQuietGapMs: Math.max(...events.slice(1).map((time, i) => time - events[i]!)),
        elapsedMs,
        timeToAnswerMs: answer.trim() ? elapsedMs : null,
      })
    );
    messages.push(...(await result.response).messages);
  }
}

for (const evidence of EVIDENCE_CASES) console.log(JSON.stringify(await scripted(evidence)));
if (model) await Promise.all(EVIDENCE_CASES.map((evidence) => modelRun(evidence, model)));
