import { tool } from "ai";
import { z } from "zod";

import {
  CONTEXT_SOURCE_KINDS,
  parseContextRef,
  type ContextSources,
} from "@/lib/llm/subagents/orchestrator/context-sources";
import {
  CONTEXT_PAGE_CHARS,
  frameContextData,
} from "@/lib/llm/subagents/threads/context-items";

export const MEMORY_OFF_ERROR = "Memory is off for this turn, so saved memories can't be read.";

/**
 * The orchestrator's search and full-detail lookup over the user's own saved context. Every hit
 * carries a ref that `dispatch_subagent` and `worktable` accept as shorthand.
 */
export function createContextLookupTool(sources: ContextSources, memoryEnabled: boolean) {
  return tool({
    description:
      "Search or read the user's saved context before briefing a subagent: saved memories, rabbit holes and Strata pages (Strata search matches titles). search returns refs; read returns one ref in full, in pages. Attach a ref to a dispatch with shorthand: [ref].",
    inputSchema: z.object({
      action: z.enum(["search", "read"]),
      source: z.enum(CONTEXT_SOURCE_KINDS).optional().describe("search: where to look."),
      query: z.string().min(1).max(500).optional().describe("search: a few topical words."),
      ref: z
        .string()
        .max(128)
        .optional()
        .describe("read: memory:<id>, rabbithole:<sessionId>[/<nodeId>] or strata:<pageId>."),
      offset: z.number().int().nonnegative().optional().describe("read: where to resume."),
    }),
    execute: async ({ action, source, query, ref, offset = 0 }) => {
      const kind = action === "search" ? source : parseContextRef(ref ?? "")?.kind;

      if (kind === "memory" && !memoryEnabled) return { ok: false, error: MEMORY_OFF_ERROR };

      if (action === "search") {
        return source && query
          ? sources.search(source, query)
          : { ok: false, error: "search needs source and query." };
      }
      if (!ref) return { ok: false, error: "read needs a ref." };
      const found = await sources.read(ref);

      if (!found.ok) return found;
      const { text, ...document } = found.document;
      const content = text.slice(offset, offset + CONTEXT_PAGE_CHARS);
      const next = offset + content.length;

      return {
        ok: true,
        ...document,
        offset,
        totalChars: text.length,
        nextOffset: next < text.length ? next : null,
        content,
      };
    },
    toModelOutput: ({ output }) => ({ type: "text", value: frameContextData(output) }),
  });
}
