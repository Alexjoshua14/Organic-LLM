import type { UIMessage } from "ai";
import type { RunSubagentThreadTurnInput } from "@/lib/llm/subagents/worker/run-in-thread";
import type { SubagentAccess } from "@/lib/llm/subagents/worker/tool-access";

import { buildSubagentGoalMessage } from "@/lib/llm/subagents/threads/messages";
import { runSubagentThreadTurn } from "@/lib/llm/subagents/worker/run-in-thread";
import { models } from "@/lib/schemas/chat-models";

/** Runs one assignment through the production worker over an in-memory thread. */
export async function runAssignment(
  options: Partial<RunSubagentThreadTurnInput> & {
    history?: UIMessage[];
    /** Texts `read_context_item` can return, as item-0, item-1… */
    items?: string[];
    access?: SubagentAccess;
  } = {}
) {
  const { history = [], items = [], access, ...input } = options;
  const saved: UIMessage[] = [];
  const states: string[] = [];
  const result = await runSubagentThreadTurn({
    goal: {
      goalId: "goal",
      agentId: "agent-planner",
      assignedAt: 1,
      orchestratorId: "parent",
      goal: "Summarise the attached notes.",
    },
    threadId: "child",
    modelId: models.anthropic.haiku.id,
    ownerId: "owner",
    zeroDataRetention: true,
    assignment: buildSubagentGoalMessage({
      goal: "Summarise the attached notes.",
      goalId: "goal",
      id: "goal",
      access,
      subagentContext: {
        version: 1,
        items: items.map((text, index) => ({
          itemId: `item-${index}`,
          kind: "note",
          label: null,
          text,
          sourceMessageId: null,
          agentId: null,
        })),
        history: { mode: "continue", messageIds: history.map(({ id }) => id) },
      },
    }),
    store: {
      loadMessages: async () => history,
      appendMessages: async (_, rows) => {
        saved.push(...rows);

        return true;
      },
      setStatus: async (_, status) => {
        states.push(status);
      },
    },
    ...input,
  });
  const reply = saved.at(-1);
  const text = reply?.parts.findLast((part) => part.type === "text");

  return {
    result,
    states,
    saved,
    text: text?.type === "text" ? text.text : undefined,
    failed: (reply?.metadata as { failed?: boolean } | undefined)?.failed === true,
  };
}
