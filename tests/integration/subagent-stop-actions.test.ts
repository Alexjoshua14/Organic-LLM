import type { MessageSendQueueRow } from "@/lib/schemas/message-send-queue";

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";
import * as nextServer from "next/server";

import { mockModulePreservingReal } from "../helpers/module-mock";

import { POST } from "@/app/api/chat/[id]/arcadia/subagents/[subagentThreadId]/route";
import * as queue from "@/data/supabase/message-send-queue";
import * as children from "@/data/supabase/subagent-threads";
import * as chatGate from "@/lib/api/chat-llm-gate";
import * as ownership from "@/lib/api/require-owned-thread";
import * as activity from "@/lib/rate-limit/chats";

const actor = { sbUserId: "owner", clerkUserId: "account" };
const id = "00000000-0000-4000-8000-000000000001";
const subagentThreadId = "00000000-0000-4000-8000-000000000002";
const statusAt = Date.parse("2026-12-01T12:00:00.123Z");
const row = {
  threadId: subagentThreadId,
  agentId: "worker",
  status: "blocked",
  statusAt: new Date(statusAt).toISOString(),
};
const owner = mock<typeof ownership.requireOwnedThread>();
const gate = mock<typeof chatGate.requireLlmChatActor>();
const limit = mock<typeof activity.checkChatsActivityLimit>();
const list = mock<typeof children.listSubagentThreadRows>();
const move = mock<typeof children.moveSubagentThreadStatus>();
const open = mock<typeof queue.listOpenQueuedMessages>();
const after = mock(() => {});
let restore: Array<() => void>;

function post(body: unknown) {
  const request = new Request(
    "https://organic.test/api/chat/" + id + "/arcadia/subagents/" + subagentThreadId,
    {
      method: "POST",
      body: JSON.stringify(body),
    }
  );

  return POST(request, { params: Promise.resolve({ id, subagentThreadId }) });
}

beforeEach(() => {
  for (const fn of [owner, gate, limit, list, move, open, after]) fn.mockClear();
  owner.mockResolvedValue({ ok: true, actor });
  gate.mockResolvedValue({ data: actor, error: null });
  limit.mockResolvedValue({ success: true });
  list.mockResolvedValue([row]);
  move.mockResolvedValue(new Date().toISOString());
  open.mockResolvedValue([]);
  restore = [
    mockModulePreservingReal("@/lib/api/require-owned-thread", ownership, {
      requireOwnedThread: owner,
    }),
    mockModulePreservingReal("@/lib/api/chat-llm-gate", chatGate, { requireLlmChatActor: gate }),
    mockModulePreservingReal("@/lib/rate-limit/chats", activity, {
      checkChatsActivityLimit: limit,
    }),
    mockModulePreservingReal("@/data/supabase/subagent-threads", children, {
      listSubagentThreadRows: list,
      moveSubagentThreadStatus: move,
    }),
    mockModulePreservingReal("@/data/supabase/message-send-queue", queue, {
      listOpenQueuedMessages: open,
    }),
    mockModulePreservingReal("next/server", nextServer, { after }),
  ];
});
afterEach(() => {
  for (const reset of restore.reverse()) reset();
});

describe("POST a stopped subagent action", () => {
  test("requires the board timestamp and ownership before touching a child", async () => {
    expect((await post({ action: "resume" })).status).toBe(400);
    expect((await post({ action: "dismiss", statusAt: "yesterday" })).status).toBe(400);
    expect(owner).not.toHaveBeenCalled();
    owner.mockResolvedValue({
      ok: false,
      response: nextServer.NextResponse.json({}, { status: 403 }),
    });
    expect((await post({ action: "resume", statusAt })).status).toBe(403);
    expect(gate).not.toHaveBeenCalled();
    expect(list).not.toHaveBeenCalled();
  });

  test("dismiss only moves the observed child to idle and never spends a model turn", async () => {
    expect((await post({ action: "dismiss", statusAt })).status).toBe(200);
    expect(owner).toHaveBeenCalledWith(id);
    expect(list).toHaveBeenCalledWith(id, actor.sbUserId);
    expect(limit).toHaveBeenCalledWith(actor.clerkUserId);
    expect(move).toHaveBeenCalledWith({
      threadId: subagentThreadId,
      ownerId: actor.sbUserId,
      from: row,
      to: "idle",
    });
    expect(gate).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  test("a stale tab cannot act on another stop or schedule work", async () => {
    for (const action of ["dismiss", "resume"]) {
      expect((await post({ action, statusAt: statusAt - 1 })).status).toBe(409);
    }
    expect(move).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });

  test("resume respects the plan gate and reuses a queued assignment only after the status changes", async () => {
    gate.mockResolvedValueOnce({ data: null, error: new Response(null, { status: 429 }) });
    expect((await post({ action: "resume", statusAt })).status).toBe(429);
    expect(gate).toHaveBeenCalledWith({ streamAdmission: "atomic" });
    expect(list).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();

    open.mockResolvedValue([
      { status: "pending", payload: { subagentRun: {} } } as MessageSendQueueRow,
    ]);
    move.mockResolvedValueOnce(null);
    expect((await post({ action: "resume", statusAt })).status).toBe(409);
    expect(after).not.toHaveBeenCalled();
    expect((await post({ action: "resume", statusAt })).status).toBe(200);
    expect(open).toHaveBeenCalledWith({
      threadId: subagentThreadId,
      ownerId: actor.sbUserId,
      throwOnError: true,
    });
    expect(after).toHaveBeenCalledTimes(1);
  });

  test("an unavailable queue cannot cause a duplicate continuation", async () => {
    open.mockRejectedValueOnce(new Error("Unavailable"));
    expect((await post({ action: "resume", statusAt })).status).toBe(503);
    expect(move).not.toHaveBeenCalled();
    expect(after).not.toHaveBeenCalled();
  });
});
