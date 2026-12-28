import { models } from "@/lib/schemas/chat";
import type { Activity } from "@/lib/arcadia/multitask/activity";
export { describeActivity, type Activity } from "@/lib/arcadia/multitask/activity";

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
