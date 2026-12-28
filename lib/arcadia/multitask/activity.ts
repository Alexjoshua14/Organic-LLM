import type { ArcadiaSubagentStatus } from "@/lib/arcadia/multitask/types";

export type Activity = {
  role: string;
  modelId?: string | null;
  agentId: string;
  name: string;
  goalId: string;
  status: ArcadiaSubagentStatus;
  calls: {
    id: string;
    tool: string;
    pending?: boolean;
    failed?: boolean;
    sources: { url: string; title: string }[];
  }[];
};

export function describeActivity({ status, calls }: Activity, receiving = false) {
  const urls = new Set<string>();
  const unique = new Map(calls.map((call, index) => [call.id?.trim() ? call.id : index, call]));
  const searchUrls = new Set<string>();
  let searches = 0;
  let reaching = false;
  const trace = Array.from(unique, ([key, call]) => {
    const search = call.tool === "research_search" && !call.pending && !call.failed;
    if (search) searches++;
    if (call.pending && status === "working") reaching = true;
    if (!call.pending && !call.failed) {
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
    working: reaching
      ? trace.some(({ call }) => call.pending && call.tool === "research_search")
        ? "Searching"
        : "Using a tool"
      : receiving
        ? "Received"
        : "Working",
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
