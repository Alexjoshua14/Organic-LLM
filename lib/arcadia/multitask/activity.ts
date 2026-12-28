import type { ArcadiaSubagentStatus } from "@/lib/arcadia/multitask/types";

export type Activity = {
  role: string;
  modelId?: string | null;
  agentId: string;
  name: string;
  goalId: string;
  status: ArcadiaSubagentStatus;
  calls: ActivityCall[];
  /** Calls no longer kept, because the assignment made more than the record holds. */
  earlierCalls?: number;
};

export type ActivityCall = {
  id: string;
  tool: string;
  pending?: boolean;
  failed?: boolean;
  /** The run ended before this call reported back. */
  unfinished?: boolean;
  /** What the call did, in words. Falls back to the tool's name. */
  label?: string;
  /** Status verb while the call is pending. */
  verb?: string;
  /** Where the result came from, e.g. a branch and commit. */
  detail?: string;
  /** Tickets or documents the call returned; unlike sources, a link is optional. */
  items?: { id: string; title?: string; url?: string }[];
  /** Web results. */
  sources: { url: string; title: string }[];
};

export function isWebSearchTool(tool: string): boolean {
  return tool === "research_search" || tool === "web_search";
}

export function activityCallLabel({ label, tool }: ActivityCall): string {
  return label ?? (isWebSearchTool(tool) ? "Web search" : tool.replaceAll("_", " "));
}

export function describeActivity({ status, calls }: Activity, receiving = false) {
  const urls = new Set<string>();
  const unique = new Map(calls.map((call, index) => [call.id?.trim() ? call.id : index, call]));
  const searchUrls = new Set<string>();
  let searches = 0;
  let reaching = false;
  let pendingVerb = "Using a tool";
  const trace = Array.from(unique, ([key, call]) => {
    const settled = !call.pending && !call.failed && !call.unfinished;
    const search = isWebSearchTool(call.tool) && settled;

    if (search) searches++;
    if (call.pending && status === "working") {
      reaching = true;
      pendingVerb = call.verb ?? (isWebSearchTool(call.tool) ? "Searching" : "Using a tool");
    }
    if (settled) {
      for (const { url } of call.sources) {
        if (!url.trim()) continue;
        urls.add(url);
        if (search) searchUrls.add(url);
      }
    }
    return { key: typeof key === "number" ? `position:${key}` : `id:${key}`, call, search };
  });
  const verb = {
    idle: "Ready",
    working: reaching ? pendingVerb : receiving ? "Received" : "Working",
    blocked: "Blocked",
    done: "Reported",
  }[status];

  return {
    verb,
    reaching,
    trace,
    searches,
    searchSources: searchUrls.size,
    count: urls.size,
    state: status === "done" ? ("complete" as const) : status,
  };
}
