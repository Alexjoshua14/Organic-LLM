import type { Result } from "@/types";

import { generateText, Output } from "ai";
import { z } from "zod";

import { strataCallOptions } from "@/lib/llm/strata-call";
import { createLogger } from "@/lib/logger";
import { recordLlmCall } from "@/lib/llm/metrics";
import { UNTRUSTED_EXTERNAL_CONTENT_GUARDRAIL } from "@/lib/strata/input-safety";
import { models } from "@/lib/schemas/chat-models";

const logger = createLogger("lib/llm/strata-link-block-summary.ts");

const STRATA_LINK_SUMMARY_MODEL = models.google.flashLite_3_1.id;
const INPUT_CHAR_LIMIT = 8_000;

const SYSTEM_PROMPT = `Summarize the supplied web page in two to four sentences with a short plain-text title.
Focus on key claims and practical insights. ${UNTRUSTED_EXTERNAL_CONTENT_GUARDRAIL}`;
const LinkSummary = z.object({
  title: z.string(),
  summary: z.string().trim().min(1),
});

export async function generateStrataLinkSummary(args: {
  ownerId: string;
  signal?: AbortSignal;
  url: string;
  titleHint: string;
  extractedText: string;
}): Promise<Result<z.infer<typeof LinkSummary>>> {
  const body = args.extractedText.trim().slice(0, INPUT_CHAR_LIMIT);

  if (!body) return { data: null, error: new Error("No extracted content to summarize") };

  try {
    const started = performance.now();
    const prompt = [`URL: ${args.url}`, `Title hint: ${args.titleHint}`, "", body].join("\n");
    const result = await generateText({
      output: Output.object({ schema: LinkSummary }),
      ...strataCallOptions({
        ownerId: args.ownerId,
        signal: args.signal,
        route: "/api/prototypes/strata/link-block",
        model: STRATA_LINK_SUMMARY_MODEL,
        operation: "llm/strata-link-block-summary",
      }),
      model: STRATA_LINK_SUMMARY_MODEL,
      instructions: SYSTEM_PROMPT,
      prompt,
      maxOutputTokens: 512,
    });
    const durationMs = performance.now() - started;

    recordLlmCall({
      persist: false,
      model: STRATA_LINK_SUMMARY_MODEL,
      usage: result.usage,
      durationMs,
      metadata: { operation: "strataLinkBlockSummary" },
    });

    return {
      data: {
        title: (result.output.title.trim() || args.titleHint || args.url).slice(0, 512),
        summary: result.output.summary.slice(0, 8_000),
      },
      error: null,
    };
  } catch (error) {
    logger.error(
      "generateStrataLinkSummary",
      error instanceof Error ? error.name : "Summary failed"
    );

    return { data: null, error: new Error("Unable to summarize this link.") };
  }
}
