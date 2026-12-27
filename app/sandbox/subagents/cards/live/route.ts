import type { Activity } from "../_components/next-agent-activity";

import {
  getSubagentThreadLink,
  listSubagentThreadRows,
  readThreadMessagesWithAdmin,
} from "@/data/supabase/subagent-threads";
import { requireOwnedThread } from "@/lib/api/require-owned-thread";
import { SUBAGENT_REPLY_MESSAGE_SOURCE } from "@/lib/llm/subagents/threads/messages";
import {
  buildSubagentThreadSnapshot,
  SUBAGENT_SNAPSHOT_MESSAGE_WINDOW,
} from "@/lib/llm/subagents/threads/snapshot";

export async function GET(request: Request) {
  if (process.env.NODE_ENV !== "development") return new Response(null, { status: 404 });
  const id = new URL(request.url).searchParams.get("thread");

  if (!id) return new Response(null, { status: 400 });
  const gate = await requireOwnedThread(id);

  if (!gate.ok) return gate.response;
  const owner = gate.actor.sbUserId;
  const link = await getSubagentThreadLink(id, owner);

  if (!link) return new Response(null, { status: 404 });
  const row = (await listSubagentThreadRows(link.parentThreadId, owner)).find(
    (item) => item.threadId === id && item.agentId === link.agentId
  );

  if (!row) return new Response(null, { status: 404 });
  const messages = await readThreadMessagesWithAdmin({
    threadId: id,
    ownerId: owner,
    limit: SUBAGENT_SNAPSHOT_MESSAGE_WINDOW,
  });
  const {
    agentId,
    name,
    role,
    modelId,
    status,
    latestGoalId: goalId,
  } = buildSubagentThreadSnapshot(row, messages);

  if (!goalId) return new Response(null, { status: 409 });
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
      if (
        part.type !== "dynamic-tool" ||
        !part.toolName.startsWith("research_") ||
        part.state !== "output-available" ||
        part.preliminary
      )
        continue;
      const output = part.output as {
        sources?: unknown;
        error?: unknown;
        success?: boolean;
        threadId?: string;
      } | null;

      if (!output || (output.threadId && output.threadId !== id)) continue;
      const sources =
        part.toolName === "research_search" && Array.isArray(output.sources)
          ? output.sources.flatMap((source) =>
              typeof source?.url === "string" && source.url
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

  if (status === "done" && !successfulReply) return new Response(null, { status: 409 });

  return Response.json({ agentId, name, role, modelId, status, goalId, calls } satisfies Activity, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
