import type { ArcadiaSubagentStatus } from "@/lib/arcadia/multitask/types";

import { models } from "@/lib/schemas/chat";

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
    working: reaching ? "Searching" : receiving ? "Received" : "Working",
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

type Call = Activity["calls"][number];
type DemoEvent = { status: Activity["status"]; call?: Call };

function search(id: string, ...titles: string[]): DemoEvent[] {
  const call = { id, tool: "research_search", sources: [] };
  return [
    { status: "working", call: { ...call, pending: true } },
    {
      status: "working",
      call: {
        ...call,
        failed: !titles.length,
        sources: titles.map((title) => ({
          title,
          url: `https://example.org/${title.toLowerCase().replaceAll(" ", "-")}`,
        })),
      },
    },
  ];
}

const demoEvents: DemoEvent[] = [
  { status: "idle" },
  ...search("map", "Transit map"),
  { status: "idle" },
  ...search("station", "Station guide"),
  { status: "working" },
  ...search("weekend", "Weekend timetable"),
  { status: "working", call: { id: "read", tool: "research_read", sources: [] } },
  ...search("outage"),
  { status: "blocked" },
  { status: "working" },
  ...search("retry", "Service alerts", "Weekend timetable"),
  { status: "working" },
  ...search("access", "Step-free routes", "Lift availability"),
  { status: "working" },
  ...search("fares", "Day passes", "Fare zones"),
  { status: "working" },
  ...search("return", "Last departures", "Night buses"),
  { status: "working" },
  { status: "done" },
];

export const demoLast = demoEvents.length - 1;
export function demoActivity(index: number): Activity {
  const calls = new Map<string, Call>();
  for (const { call } of demoEvents.slice(0, index + 1)) {
    if (call) calls.set(call.id, call);
  }
  return {
    agentId: "lyra",
    name: "Lyra",
    role: "Researcher",
    modelId: models.anthropic.sonnet.id,
    goalId: "demo",
    status: demoEvents[index].status,
    calls: Array.from(calls.values()),
  };
}
