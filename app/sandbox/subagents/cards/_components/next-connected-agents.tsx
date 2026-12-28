import type { Activity } from "@/lib/arcadia/multitask/activity";

import { AgentRow } from "@/components/agents/agent-row";
import { models } from "@/lib/schemas/chat";

const modelId = models.anthropic.sonnet.id;

/** Synthetic records in the shape `summarizeToolCall` stores for connected agents. */
export const CONNECTED_AGENT_SAMPLES: Activity[] = [
  {
    agentId: "agent-coder",
    name: "Reed",
    role: "Coder",
    modelId,
    goalId: "sample-git",
    status: "working",
    calls: [
      { id: "repos", tool: "chronos_list_repos", label: "Repositories", sources: [] },
      {
        id: "log",
        tool: "chronos_git",
        label: "git log · transit-map",
        detail: "main · 4f2a91c",
        sources: [],
      },
      {
        id: "status",
        tool: "chronos_git",
        label: "git status · transit-map",
        verb: "Reading",
        pending: true,
        sources: [],
      },
    ],
  },
  {
    agentId: "agent-planner",
    name: "Mira",
    role: "Planner",
    modelId,
    goalId: "sample-tickets",
    status: "done",
    calls: [
      {
        id: "list",
        tool: "ergon_list_issues",
        label: "Found 2 issues",
        items: [
          { id: "MAP-12", title: "Show step-free routes" },
          { id: "MAP-15", title: "Label night buses" },
        ],
        sources: [],
      },
      {
        id: "doc",
        tool: "ergon_get_document",
        label: "Read the document",
        items: [{ id: "Accessibility notes" }],
        sources: [],
      },
      {
        id: "save",
        tool: "ergon_save_issue",
        label: "Couldn’t update MAP-12",
        failed: true,
        sources: [],
      },
    ],
  },
];

export function NextConnectedAgents() {
  return (
    <section
      aria-label="Next connected agents"
      className="col-span-full mx-auto w-full max-w-sm space-y-stack-sm text-sm"
    >
      <p className="select-none text-xs text-muted-foreground">Next · git and ticket results</p>
      {CONNECTED_AGENT_SAMPLES.map((activity) => (
        <AgentRow key={activity.agentId} demo activity={activity} />
      ))}
    </section>
  );
}
