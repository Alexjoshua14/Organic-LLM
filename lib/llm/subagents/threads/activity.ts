import type { UIMessage } from "ai";
import type { Activity } from "@/lib/arcadia/multitask/activity";
import type { SubagentThreadRow } from "./snapshot";
import { SUBAGENT_REPLY_MESSAGE_SOURCE } from "./messages";

/** Only project displayable fields from worker replies for this assignment. */
export function readGoalActivity(
  messages: readonly UIMessage[],
  id: string,
  goalId: string,
  status: Activity["status"]
) {
  const calls: Activity["calls"] = [];
  let successfulReply = false;

  for (const message of messages) {
    const meta = message.metadata as
      | { source?: string; goalId?: string; failed?: boolean }
      | undefined;

    if (
      message.role !== "assistant" ||
      meta?.source !== SUBAGENT_REPLY_MESSAGE_SOURCE ||
      meta.goalId !== goalId
    )
      continue;
    successfulReply = !meta.failed;
    for (const part of message.parts) {
      if (part.type !== "dynamic-tool" || !part.toolName.startsWith("research_")) continue;
      const base = { id: part.toolCallId, tool: part.toolName, sources: [] };
      if (part.state === "output-error" || part.state === "output-denied") {
        calls.push({ ...base, failed: true });
        continue;
      }
      if (part.state !== "output-available" || part.preliminary) {
        if (
          status === "working" &&
          (part.state === "input-available" ||
            part.state === "input-streaming" ||
            (part.state === "output-available" && part.preliminary))
        )
          calls.push({ ...base, pending: true });
        continue;
      }
      const output = part.output as {
        sources?: unknown;
        error?: unknown;
        success?: boolean;
        threadId?: string;
      } | null;

      if (
        !output ||
        typeof output !== "object" ||
        Array.isArray(output) ||
        (output.threadId && output.threadId !== id)
      )
        continue;
      const sources =
        part.toolName === "research_search" && Array.isArray(output.sources)
          ? output.sources.flatMap((source) =>
              typeof source?.url === "string" && source.url.trim()
                ? [{ url: source.url, title: typeof source.title === "string" ? source.title : "" }]
                : []
            )
          : [];

      calls.push({
        id: part.toolCallId,
        tool: part.toolName,
        failed: Boolean(output.error) || output.success === false,
        sources,
      });
    }
  }

  return { calls, successfulReply };
}

/**
 * One assignment's calls for the board. The live record wins; replies saved before it existed
 * still carry Lyra's research calls.
 */
export function resolveGoalActivity(args: {
  row: SubagentThreadRow;
  messages: readonly UIMessage[];
  goalId: string;
  status: Activity["status"];
}): { calls: Activity["calls"]; earlierCalls?: number; successfulReply: boolean } {
  const { row, messages, goalId, status } = args;
  const saved = readGoalActivity(messages, row.threadId, goalId, status);
  const live = row.activity;

  if (live?.goalId !== goalId || !live.calls.length) return saved;

  return {
    successfulReply: saved.successfulReply,
    earlierCalls: live.earlierCalls || undefined,
    calls:
      status === "working"
        ? live.calls
        : live.calls.map((call) =>
            call.pending ? { ...call, pending: undefined, unfinished: true } : call
          ),
  };
}
