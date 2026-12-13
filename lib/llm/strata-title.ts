import type { Result } from "@/types";

import { generateShortTitleFromSummary } from "@/lib/llm/short-title-from-summary";
import { sanitizeUntrustedText } from "@/lib/strata/input-safety";

/** Use the existing heading first. Explicit title requests need at most one small model call. */
export async function generateStrataPageTitleFromSections(options: {
  pageId: string;
  ownerId: string;
  signal?: AbortSignal;
  rawText: string;
  refinedText: string;
  refinedGeneratedTitle?: string | null;
}): Promise<Result<string>> {
  const heading = options.refinedGeneratedTitle?.replace(/\s+/g, " ").trim();

  if (heading) return { data: heading.slice(0, 255), error: null };

  const source = sanitizeUntrustedText(options.refinedText.trim() || options.rawText, 2_000).trim();

  if (!source) {
    return { data: null, error: new Error("Add a source before generating a title.") };
  }

  const result = await generateShortTitleFromSummary(source, {
    contextId: options.pageId,
    operation: "strata.title",
    signal: options.signal,
    ownerId: options.ownerId,
    subject: "strata",
  });

  return result.data?.trim()
    ? result
    : { data: null, error: new Error("Couldn't suggest a title. Try again or rename the page.") };
}
