"use server";

import { auth } from "@clerk/nextjs/server";

import { generateQuickPreviewLLM, generateSourceAnalysis } from "../llm/rabbit-hole/generation";
import {
  RabbitHoleSession,
  RabbitHoleSessionSchema,
  RabbitHoleSourceAnalysis,
} from "../schemas/rabbitHoleSchemas";
import { createLogger } from "../logger";
import { getWebpageContent } from "../exa/sources";

import { assertRabbitHoleMemoryCurrent } from "./memory-access";
import { runOneGenerationStep } from "./runOneGenerationStep";

import { Result } from "@/types";
import { getSupabaseUserId } from "@/data/supabase/profiles";
import { memoryPermit } from "@/lib/memory/lifecycle/authority";
import { checkExternalFetchLimit } from "@/lib/rate-limit/external-fetch";
import { sanitizeUntrustedText, wrapUntrustedContent } from "@/lib/security/external-content";

const logger = createLogger("lib/rabbit-holes/actions.ts");

/**
 * Generate a quick preview of what will be explored (client-safe server action).
 */
export async function generateQuickPreview(
  question: string,
  context?: {
    rootQuestion?: string;
    pathHistory?: string;
    branchLabel?: string;
  }
): Promise<Result<string>> {
  const clerkUser = await auth();

  if (!clerkUser || !clerkUser.userId) {
    return {
      data: null,
      error: new Error("Unauthorized"),
    };
  }

  try {
    let prompt = `Generate a quick preview of what will be explored for: ${question}`;

    if (context?.rootQuestion && context?.branchLabel) {
      prompt = `Generate a quick preview of exploring "${context.branchLabel}" in the context of "${context.rootQuestion}". Path so far: ${context.pathHistory || "Starting"}`;
    }

    const { text } = await generateQuickPreviewLLM({ prompt });

    return {
      data: text.trim(),
      error: null,
    };
  } catch (error) {
    logger.error("generateQuickPreview", `Error generating preview: ${error}`);

    return {
      data: null,
      error: error instanceof Error ? error : new Error("Unknown error"),
    };
  }
}

/**
 * Analyze a source by fetching its content + generating LLM analysis.
 */
export async function analyzeSource(
  sourceUrl: string,
  sourceTitle: string,
  sourceSnippet?: string
): Promise<Result<RabbitHoleSourceAnalysis>> {
  const clerkUser = await auth();

  if (!clerkUser || !clerkUser.userId) {
    return {
      data: null,
      error: new Error("Unauthorized"),
    };
  }

  try {
    logger.log("analyzeSource", `Analyzing source: ${sourceUrl}`);

    const sbUserIdResult = await getSupabaseUserId(clerkUser.userId);

    if (sbUserIdResult.error || sbUserIdResult.data === null) {
      return {
        data: null,
        error: new Error("User not found in supabase"),
      };
    }

    const fetchLimit = await checkExternalFetchLimit(sbUserIdResult.data);

    if (!fetchLimit.success) {
      return {
        data: null,
        error: new Error(fetchLimit.error ?? "Too many external fetch requests"),
      };
    }

    const webpageContent = await getWebpageContent(sourceUrl);

    const safeTitle = sanitizeUntrustedText(sourceTitle, 512);
    const safeSnippet = sourceSnippet ? sanitizeUntrustedText(sourceSnippet, 2000) : "";
    const safeUrl = sanitizeUntrustedText(sourceUrl, 2048);

    const contextInfo = webpageContent
      ? `${wrapUntrustedContent({
          kind: "webpage",
          sourceUrl: safeUrl,
          title: safeTitle,
          text: webpageContent,
        })}\n\n`
      : "";

    const prompt = `Analyze the following source:

Title: ${safeTitle}
URL: ${safeUrl}
${safeSnippet ? `Snippet: ${safeSnippet}` : ""}

${contextInfo}

Provide a comprehensive analysis that helps the user understand this source's key information and relevance.`;

    const { object } = await generateSourceAnalysis({ prompt });

    const analysis: RabbitHoleSourceAnalysis = {
      ...object,
      originalUrl: sourceUrl,
    };

    logger.log("analyzeSource", `Analysis completed for: ${sourceUrl}`);

    return {
      data: analysis,
      error: null,
    };
  } catch (error) {
    logger.error("analyzeSource", `Error analyzing source: ${error}`);

    return {
      data: null,
      error: error instanceof Error ? error : new Error("Unknown error"),
    };
  }
}

export type GenerateRabbitHoleNodeOptions = {
  onAfterSources?: (session: RabbitHoleSession) => Promise<void>;
  onAfterArticle?: (session: RabbitHoleSession) => Promise<void>;
  onAfterBranches?: (session: RabbitHoleSession) => Promise<void>;
};

/** Interactive calls and the background worker share one fenced generation path. */
export async function generateRabbitHoleNode(
  session: RabbitHoleSession,
  nodeId: string,
  options?: GenerateRabbitHoleNodeOptions
): Promise<Result<RabbitHoleSession>> {
  try {
    const { userId } = await auth();

    if (!userId) return { data: null, error: new Error("Unauthorized") };
    const profile = await getSupabaseUserId(userId);

    if (profile.error || !profile.data) return { data: null, error: new Error("User not found") };
    const ownerId = profile.data;
    const fence = await memoryPermit(ownerId);
    const memory = fence && { ownerId, fence };
    let current = RabbitHoleSessionSchema.parse(session);
    const node = current.nodesById[nodeId];

    if (!node || node.id !== nodeId) return { data: null, error: new Error("Node not found") };
    if (node.articleHtml?.trim())
      return { data: null, error: new Error("Node already has content") };

    for (const [step, callback] of [
      ["sources", options?.onAfterSources],
      ["article", options?.onAfterArticle],
      ["branch_suggestions", options?.onAfterBranches],
    ] as const) {
      const result = await runOneGenerationStep(current, nodeId, step, { ownerId, memory });

      if (result.error || !result.data) return result;
      current = result.data;
      await assertRabbitHoleMemoryCurrent(memory);
      await callback?.(current);
    }
    await assertRabbitHoleMemoryCurrent(memory);

    return { data: current, error: null };
  } catch {
    return { data: null, error: new Error("Could not generate this article. Please retry.") };
  }
}
