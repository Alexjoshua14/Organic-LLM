import type { UIMessage } from "ai";
import type { SubagentGoalMessageMetadata } from "../threads/messages";

import { isErgonAgentReadTool } from "@/lib/llm/ergon-read-tools";
import { STRATA_READ_TOOLS } from "@/lib/llm/strata-toolset/instructions";

export type SubagentAccess = "read" | "write";

/** Opt-in product feedback: the one tool a read-only run may use to send something out. */
const BUG_REPORT_TOOL = "report_organic_bug";

const READ_ONLY_ASSIGNMENT_INSTRUCTIONS =
  "This assignment is read-only: no tool here can create, change or start anything outside this thread. If the work calls for a change, describe it in your report as not done.";

export function readOnlyInstructions(toolNames: ReadonlyArray<string>): string {
  return toolNames.includes(BUG_REPORT_TOOL)
    ? `${READ_ONLY_ASSIGNMENT_INSTRUCTIONS} The one exception is ${BUG_REPORT_TOOL}, which may report an Organic LLM tool failure.`
    : READ_ONLY_ASSIGNMENT_INSTRUCTIONS;
}

/**
 * Tools a read-only assignment keeps. Anything missing here counts as a write, so a new tool stays
 * out of read-only runs until someone lists it. Research tools save only to the thread's own
 * evidence ledger.
 */
const WORKER_READ_TOOLS = new Set([
  ...STRATA_READ_TOOLS,
  "read_context_item",
  "web_search",
  "search_memories",
  "list_recent_memories",
  "get_more_chat_history",
  "get_full_chat_history",
  "get_messages_from_date",
  "resolve_thread_reference",
  "chronos_list_repos",
  "chronos_git",
  "research_capabilities",
  "research_search",
  "research_read",
  "research_scrape",
  "research_map",
  "research_crawl",
  "research_parse_document",
  "research_source",
  "research_record_claim",
  "research_annotations",
  "research_publish",
  "research_audit",
]);

/** Whether a read-only run may have this tool: every read, plus the bug report. */
export function allowedWhenReadOnly(name: string): boolean {
  return WORKER_READ_TOOLS.has(name) || isErgonAgentReadTool(name) || name === BUG_REPORT_TOOL;
}

/** Only an assignment saved with write access can change things; older or partial ones read. */
export function assignmentAccess(assignment: UIMessage | undefined): SubagentAccess {
  const metadata = assignment?.metadata as Partial<SubagentGoalMessageMetadata> | undefined;

  return metadata?.access === "write" ? "write" : "read";
}

/** Naming a write tool in a read-only dispatch is a mistake to fix, not a tool to drop quietly. */
export function checkToolAccess(
  requested: ReadonlyArray<string>,
  access: SubagentAccess
): { ok: true } | { ok: false; error: string } {
  const writes = access === "write" ? [] : requested.filter((name) => !allowedWhenReadOnly(name));

  return writes.length === 0
    ? { ok: true }
    : {
        ok: false,
        error: `This dispatch is read-only, so it can't include ${writes.join(", ")}. Set access to "write" only if the user asked for that change.`,
      };
}
