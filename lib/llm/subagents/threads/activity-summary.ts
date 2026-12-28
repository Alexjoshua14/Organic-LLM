import type { ActivityCall } from "@/lib/arcadia/multitask/activity";

import { isWebSearchTool } from "@/lib/arcadia/multitask/activity";
import { externalUrl, resolveConnectorActivity } from "@/lib/chat/connector-activity";

/** `research_search` returns at most 10 results, so a full search still counts in full. */
const MAX_LINKS = 10;
const MAX_TEXT = 120;
const MAX_URL = 1_000;

type ToolCall = { toolCallId: string; toolName: string; input: unknown };
type ToolOutcome =
  | { state: "pending" }
  | { state: "threw" }
  | { state: "returned"; output: unknown };

/** Tools whose arguments and results are private context: only the fact of the call is shown. */
const NAMED_CALLS: Record<string, { label: string; verb: string }> = {
  search_memories: { label: "Memory search", verb: "Searching" },
  list_recent_memories: { label: "Recent memories", verb: "Reading" },
  get_more_chat_history: { label: "Earlier messages", verb: "Reading" },
  get_full_chat_history: { label: "Earlier messages", verb: "Reading" },
  get_messages_from_date: { label: "Earlier messages", verb: "Reading" },
  read_context_item: { label: "Shared context", verb: "Reading" },
  chronos_list_repos: { label: "Repositories", verb: "Reading" },
};

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function text(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const clean = value.replace(/\s+/g, " ").trim();

  return clean.length > MAX_TEXT ? `${clean.slice(0, MAX_TEXT)}…` : clean || undefined;
}

function link(value: unknown): string | undefined {
  const url = externalUrl(value);

  return url && url.length <= MAX_URL ? url : undefined;
}

/** Tools here mostly report failure as data instead of throwing. */
function reportsFailure(output: Record<string, unknown>): boolean {
  return (
    Boolean(output.error) ||
    output.isError === true ||
    output.ok === false ||
    output.success === false ||
    output.timedOut === true ||
    // Git exits 1 for ordinary answers such as "no match"; real errors are higher.
    (typeof output.exitCode === "number" && output.exitCode > 1)
  );
}

function webSources(toolName: string, output: Record<string, unknown>): ActivityCall["sources"] {
  const results = toolName === "web_search" ? record(output.data).results : output.sources;

  if (!isWebSearchTool(toolName) || !Array.isArray(results)) return [];

  return results
    .flatMap((value) => {
      const url = link(record(value).url);

      return url ? [{ url, title: text(record(value).title) ?? "" }] : [];
    })
    .slice(0, MAX_LINKS);
}

function gitCall(input: Record<string, unknown>, output: Record<string, unknown>) {
  // The arguments and the echoed command line can hold paths or search text, so neither is kept.
  const command =
    typeof input.command === "string" && /^[a-z-]{1,20}$/.test(input.command) ? input.command : "";
  const repo = text(output.repo ?? input.repo);
  const branch = text(output.branch);
  const head =
    typeof output.head === "string" && /^[0-9a-f]{7,64}$/i.test(output.head)
      ? output.head.slice(0, 7)
      : undefined;

  return {
    label: [`git ${command}`.trim(), repo].filter(Boolean).join(" · "),
    verb: "Reading",
    detail: [branch, head].filter(Boolean).join(" · ") || undefined,
  };
}

function ergonDocuments(toolName: string, output: Record<string, unknown>) {
  const documents =
    toolName === "ergon_get_document"
      ? [output]
      : toolName === "ergon_list_documents" && Array.isArray(output.documents)
        ? output.documents
        : [];

  return documents.flatMap((value) => {
    const name = text(record(value).title) ?? text(record(value).path);

    return name ? [{ id: name, url: link(record(value).url) }] : [];
  });
}

/**
 * The only path from a tool call to the stored activity record. It names each field it keeps, so
 * raw input, output and error text cannot reach the board; an unknown tool shows only its name.
 */
export function summarizeToolCall(call: ToolCall, outcome: ToolOutcome): ActivityCall {
  const { toolName } = call;
  const input = record(call.input);
  const output = record(outcome.state === "returned" ? outcome.output : undefined);
  const failed = outcome.state === "threw" || reportsFailure(output);
  const base: ActivityCall = {
    id: call.toolCallId,
    tool: toolName,
    sources: failed ? [] : webSources(toolName, output),
    ...(outcome.state === "pending" ? { pending: true } : {}),
    ...(failed ? { failed: true } : {}),
  };

  if (toolName === "chronos_git") return { ...base, ...gitCall(input, output) };
  if (Object.hasOwn(NAMED_CALLS, toolName)) return { ...base, ...NAMED_CALLS[toolName] };

  const connector = resolveConnectorActivity({
    toolName,
    input: call.input,
    output: outcome.state === "returned" ? outcome.output : undefined,
    state:
      outcome.state === "pending"
        ? "input-available"
        : outcome.state === "threw"
          ? "output-error"
          : "output-available",
  });

  if (!connector) return base;
  // `details` is left out on purpose: it carries queries, comment bodies and error text.
  const tickets = connector.ticket ? [connector.ticket] : connector.tickets;
  const items = failed
    ? []
    : [
        ...tickets.map(({ id, title, url }) => ({ id, title: text(title), url: link(url) })),
        ...ergonDocuments(toolName, output),
      ].slice(0, MAX_LINKS);

  return {
    ...base,
    label: connector.summary.replace(/…$/, ""),
    verb: connector.verb,
    ...(items.length ? { items } : {}),
  };
}
