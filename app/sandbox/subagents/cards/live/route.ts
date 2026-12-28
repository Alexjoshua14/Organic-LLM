import type { Activity } from "@/lib/arcadia/multitask/activity";

import {
  getSubagentThreadLink,
  listSubagentThreadRows,
  readThreadMessagesWithAdmin,
} from "@/data/supabase/subagent-threads";
import { requireOwnedThread } from "@/lib/api/require-owned-thread";
import { readGoalActivity } from "@/lib/llm/subagents/threads/activity";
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
  const { calls, successfulReply } = readGoalActivity(messages, id, goalId, status);
  if (status === "done" && !successfulReply) return new Response(null, { status: 409 });

  return Response.json({ agentId, name, role, modelId, status, goalId, calls } satisfies Activity, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
