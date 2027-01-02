import type { RabbitHoleMemoryAccess } from "./memory-access";
import type { RabbitHoleNode } from "@/lib/schemas/rabbitHoleSchemas";

import { generateText } from "ai";

import { assertRabbitHoleMemoryCurrent, guardedRabbitHoleHooks } from "./memory-access";

import {
  createAuthenticatedLlmBudgetHooks,
  createOwnerLlmBudgetHooks,
  budgetModelId,
} from "@/lib/plans/llm-budget-hooks";
import {
  RABBIT_HOLE_NODE_SUMMARY_MAX_OUTPUT_TOKENS,
  RABBIT_HOLE_NODE_SUMMARY_MODEL,
} from "@/lib/rabbit-holes/graph-context-models";
import { extractReadableText } from "@/lib/security/external-content/extract-text";
import { createLogger } from "@/lib/logger";

const logger = createLogger("lib/rabbit-holes/node-summary.ts");

const NODE_SUMMARY_SYSTEM = `You write a dense reference summary of a rabbit hole article node for retrieval and LLM context.
Cover: topic, main claims, key takeaways, notable sources (titles/URLs when present), and cross-references.
Use compact bullets or short paragraphs. Do not invent facts. Max ~1500 words.`;

export function nodeHasSummaryContent(node: RabbitHoleNode): boolean {
  return Boolean(node.summary?.trim() || node.articleHtml?.trim());
}

export async function formatNodeSummaryDocument(node: RabbitHoleNode): Promise<string> {
  const title = node.title?.trim() || node.userQuestion?.trim() || "Untitled";
  const summary = node.summary?.trim();

  if (summary) {
    return `Title: ${title}\nQuestion: ${node.userQuestion}\nSummary:\n${summary}`;
  }

  const takeaways = node.keyTakeaways?.length
    ? `Key takeaways: ${node.keyTakeaways.join(" | ")}`
    : "";
  const sources = (node.sources ?? [])
    .slice(0, 8)
    .map((s) => `- ${s.title} (${s.url})`)
    .join("\n");
  const { text: articleText } = await extractReadableText(node.articleHtml ?? "", {
    maxChars: 12_000,
  });

  return [
    `Title: ${title}`,
    `Question: ${node.userQuestion}`,
    takeaways,
    sources ? `Sources:\n${sources}` : "",
    articleText ? `Article excerpt:\n${articleText}` : "",
  ]
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Generate a stored summary for a completed article node (~2000 output token cap).
 */
export async function generateRabbitHoleNodeSummary(
  node: RabbitHoleNode,
  ownerId?: string | null,
  memory?: RabbitHoleMemoryAccess | null
): Promise<string> {
  const sourceDoc = await formatNodeSummaryDocument(node);
  const modelId = budgetModelId(RABBIT_HOLE_NODE_SUMMARY_MODEL);
  const operation = "rabbit-holes/node-summary";
  const budgetHooks = ownerId
    ? await createOwnerLlmBudgetHooks({ ownerId, modelId, operation })
    : await createAuthenticatedLlmBudgetHooks({ modelId, operation });

  const { text } = await generateText({
    ...guardedRabbitHoleHooks(budgetHooks, memory),
    model: RABBIT_HOLE_NODE_SUMMARY_MODEL,
    instructions: NODE_SUMMARY_SYSTEM,
    prompt: sourceDoc,
    maxOutputTokens: RABBIT_HOLE_NODE_SUMMARY_MAX_OUTPUT_TOKENS,
    temperature: 0.2,
  });

  await assertRabbitHoleMemoryCurrent(memory);
  const trimmed = text.trim();

  logger.log(
    "generateRabbitHoleNodeSummary",
    `Generated summary for node ${node.id} (${trimmed.length} chars)`
  );

  return trimmed;
}

export async function ensureRabbitHoleNodeSummary(
  node: RabbitHoleNode,
  ownerId?: string | null,
  memory?: RabbitHoleMemoryAccess | null
): Promise<string> {
  const existing = node.summary?.trim();

  if (existing) return existing;

  if (!node.articleHtml?.trim()) return "";

  // A historical source list may predate the generation that produced this article.
  const generated = await generateRabbitHoleNodeSummary({ ...node, sources: [] }, ownerId, memory);

  return generated;
}
