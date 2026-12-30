import type { RabbitHoleToolsetDeps } from "@/lib/llm/rabbit-hole-toolset/deps";
import type { ManageTasksDeps } from "@/lib/llm/ergon-tasks-execute";
import type { RabbitHoleSession } from "@/lib/schemas/rabbitHoleSchemas";
import type { TaskWithCategory } from "@/lib/ergon/types";

import { afterEach, beforeEach, describe, expect, mock, test } from "bun:test";

import {
  ERGON_TEST_OWNER,
  installConnectedErgon,
  recordingErgonCalls,
  uninstallConnectedErgon,
} from "../helpers/ergon-connected";

import { resolveConnectorActivity } from "@/lib/chat/connector-activity";
import { createDelphiMemoryTools } from "@/lib/llm/delphi-memory-tools";
import { executeManageTasks } from "@/lib/llm/ergon-tasks-execute";
import { createErgonTicketTools } from "@/lib/llm/ergon-ticket-tools";
import { createRabbitHoleCreateTools } from "@/lib/llm/rabbit-hole-toolset/create-tools";
import { createKnowledgeNodeStub } from "@/lib/llm/strata-knowledge-graph-tools";
import {
  confirmWrite,
  isPlaceholderContent,
  ReadBackDenied,
  writeReceiptInstructions,
} from "@/lib/llm/write-receipts";

const NOW = "2026-01-01T00:00:00.000Z";
const options = { toolCallId: "call", messages: [] };

type Out = Record<string, any>;

const run = (tool: unknown, input: unknown) =>
  (tool as { execute: (i: unknown, o: unknown) => Promise<Out> }).execute(input, {
    ...options,
    messages: [],
  });

const mockAdd = mock(async (): Promise<any> => ({ data: null, error: "unset" }));
afterEach(() => {
  delete process.env.WRITE_RECEIPTS_DISABLED;
});

describe("write receipts", () => {
  const confirm = (read: () => Promise<{ text: string } | null>) =>
    confirmWrite({
      store: "memory",
      id: "m1",
      read,
      mismatched: (record) => (record.text === "sent" ? [] : ["text"]),
      timestamp: () => NOW,
    });

  test("verifies only a matching read-back", async () => {
    expect(await confirm(async () => ({ text: "sent" }))).toEqual({
      store: "memory",
      id: "m1",
      timestamp: NOW,
      status: "verified",
    });
    expect(await confirm(async () => ({ text: "other" }))).toMatchObject({
      status: "pending",
      reason: "mismatch",
      fields: ["text"],
    });
    expect(await confirm(async () => null)).toMatchObject({ reason: "missing" });
    expect(
      await confirm(async () => {
        throw new ReadBackDenied();
      })
    ).toMatchObject({ status: "pending", reason: "unauthorized" });
    const failed = await confirm(async () => {
      throw new Error("secret detail");
    });

    expect(failed).toMatchObject({ status: "pending", reason: "unavailable" });
    expect(JSON.stringify(failed)).not.toContain("secret detail");
  });

  test("recognizes empty, filler and template text but not real content", () => {
    for (const value of ["", "  ", "...", "Recorded.", "TBD", "N/A", "<title>", "{{body}}"]) {
      expect(isPlaceholderContent(value)).toBe(true);
    }
    for (const value of ["Prefers tea", "Fix the saved state bug", "Use <Suspense> here"]) {
      expect(isPlaceholderContent(value)).toBe(false);
    }
  });
});

describe("ticket writes", () => {
  beforeEach(async () => {
    await installConnectedErgon();
  });
  afterEach(uninstallConnectedErgon);

  const issue = {
    id: "COA-1",
    title: "Ship",
    description: "Body",
    status: "In Progress",
    priority: { value: 2, name: "High" },
    updatedAt: NOW,
  };

  async function tickets(handler: (name: string) => unknown) {
    const recorded = recordingErgonCalls(handler);
    const tools = await createErgonTicketTools(ERGON_TEST_OWNER, { callTool: recorded.callTool });

    return { ...recorded, tools };
  }

  test("claims a save only when the same user's read-back matches", async () => {
    const { tools, calls } = await tickets(() => issue);
    const saved = await run(tools.ergon_save_issue, {
      id: "COA-1",
      title: "Ship",
      state: "In Progress",
      priority: 2,
    });

    expect(saved.receipt).toEqual({
      store: "ergon",
      id: "COA-1",
      timestamp: NOW,
      status: "verified",
    });
    expect(calls.map((call) => call.name)).toEqual(["save_issue", "get_issue"]);
    expect(new Set(calls.map((call) => call.token)).size).toBe(1);
  });

  test("returns pending with field names for a mismatch or an uncomparable field", async () => {
    const { tools, calls } = await tickets((name) =>
      name === "save_issue" ? { ...issue, success: true } : issue
    );
    const saved = await run(tools.ergon_save_issue, {
      id: "COA-1",
      state: "Done",
      assignee: "me",
    });

    expect(saved.receipt).toMatchObject({
      status: "pending",
      reason: "mismatch",
      fields: ["state", "assignee"],
    });
    expect(saved).not.toHaveProperty("success");
    expect(saved.guidance).toContain("pending");
    expect(calls).toHaveLength(2);
  });

  test("returns pending when the read-back is missing, refused or a different ticket", async () => {
    for (const [readBack, reason] of [
      [{ error: "Issue not found" }, "missing"],
      [{ error: "401 Unauthorized" }, "unauthorized"],
      [{ ...issue, id: "COA-2" }, "missing"],
    ] as const) {
      const { tools } = await tickets((name) => (name === "save_issue" ? issue : readBack));
      const saved = await run(tools.ergon_save_issue, { id: "COA-1", title: "Ship" });

      expect(saved.receipt).toMatchObject({ status: "pending", reason });
    }
  });

  test("refuses placeholder content before calling Ergon", async () => {
    const { tools, calls } = await tickets(() => issue);

    expect((await run(tools.ergon_save_issue, { title: "TBD" })).error).toContain("title");
    expect((await run(tools.ergon_save_issue, { id: "COA-1", description: "" })).error).toContain(
      "clearFields"
    );
    expect(
      (await run(tools.ergon_save_comment, { issueId: "COA-1", body: "Recorded." })).error
    ).toContain("body");
    expect(calls).toHaveLength(0);
  });

  test("separates an unknown outcome from a rejected write", async () => {
    const unknown = await tickets(() => ({ error: "Ergon MCP did not respond: timeout" }));
    const rejected = await tickets(() => ({ error: "Unknown state" }));

    expect((await run(unknown.tools.ergon_save_issue, { title: "Ship" })).receipt).toMatchObject({
      status: "pending",
      id: null,
    });
    expect(await run(rejected.tools.ergon_save_issue, { title: "Ship" })).toEqual({
      error: "Unknown state",
    });
    expect(unknown.calls).toHaveLength(1);
  });

  test("verifies a comment by its id and body", async () => {
    const comment = { id: "c1", body: "Progress note", createdAt: NOW };
    const { tools } = await tickets((name) =>
      name === "save_comment" ? { id: "c1" } : { ...issue, comments: [comment] }
    );

    expect(
      (await run(tools.ergon_save_comment, { issueId: "COA-1", body: "Progress note" })).receipt
    ).toMatchObject({ status: "verified", id: "c1" });
    expect(
      (await run(tools.ergon_save_comment, { issueId: "COA-1", body: "Another note" })).receipt
    ).toMatchObject({ status: "pending", fields: ["body"] });
  });

  test("the chat activity row does not report a pending write as done", () => {
    const activity = resolveConnectorActivity({
      toolName: "ergon_save_issue",
      state: "output-available",
      input: { id: "COA-1" },
      output: { id: "COA-1", receipt: { status: "pending" } },
    });

    expect(activity?.status).toBe("unconfirmed");
    expect(activity?.summary).toContain("not confirmed");
  });
});

describe("todo writes", () => {
  function deps(readBack: (row: TaskWithCategory) => Promise<TaskWithCategory[]>) {
    let row: TaskWithCategory;
    const createTask = mock(async (input: { title: string }) => {
      row = { id: "t1", status: "todo", updated_at: NOW, ...input } as TaskWithCategory;

      return row;
    });

    return {
      createTask,
      listTasks: () => readBack(row),
    } as unknown as ManageTasksDeps & { createTask: typeof createTask };
  }

  const create = (title: string, d: ManageTasksDeps) =>
    executeManageTasks({ command: "CREATE_TASKS", tasks: [{ title }] }, d);

  test("reports each written task as verified or pending", async () => {
    const verified = await create(
      "Book dentist",
      deps(async (row) => [row])
    );
    const changed = await create(
      "Book dentist",
      deps(async (row) => [{ ...row, title: "Other" }])
    );
    const missing = await create(
      "Book dentist",
      deps(async () => [])
    );
    const denied = await create(
      "Book dentist",
      deps(async () => {
        throw new ReadBackDenied();
      })
    );

    expect(verified.receipts).toEqual([
      { store: "ergon", id: "t1", timestamp: NOW, status: "verified" } as never,
    ]);
    expect(verified.guidance).toBeUndefined();
    expect(changed.receipts).toMatchObject([{ status: "pending", fields: ["title"] }]);
    expect(missing.receipts).toMatchObject([{ reason: "missing" }]);
    expect(denied.receipts).toMatchObject([{ reason: "unauthorized" }]);
    expect(denied.guidance).toContain("pending");
  });

  test("treats empty notes as absent on create and as a clear on update", async () => {
    const created = deps(async (row) => [row]);
    const result = await executeManageTasks(
      { command: "CREATE_TASKS", tasks: [{ title: "Real task", notes: "" }] },
      created
    );

    expect(result.action).toBe("created");
    expect((created.createTask.mock.calls[0] as unknown[])[0]).not.toHaveProperty("notes");

    const updateTask = mock(async (id: string, patch: object) => ({
      id,
      title: "Real task",
      status: "todo",
      updated_at: NOW,
      ...patch,
    }));
    const cleared = await executeManageTasks(
      { command: "UPDATE_TASK", task_id: "t1", patch: { notes: "" } },
      {
        updateTask,
        listTasks: async () => [{ id: "t1", notes: "", updated_at: NOW }],
      } as unknown as ManageTasksDeps
    );

    expect(updateTask).toHaveBeenCalledWith("t1", { notes: "" });
    expect(cleared.receipts).toMatchObject([{ status: "verified" }]);
  });

  test("writes nothing when any title is a placeholder", async () => {
    const d = deps(async (row) => [row]);
    const result = await executeManageTasks(
      { command: "CREATE_TASKS", tasks: [{ title: "Real task" }, { title: "Untitled" }] },
      d
    );

    expect(result.action).toBe("error");
    expect(d.createTask).not.toHaveBeenCalled();
  });
});

describe("memory writes", () => {
  const commit = (text: string) => {
    const writes: Array<{ type: string }> = [];
    const { tools } = createDelphiMemoryTools(
      {
        sbUserId: "sb-user",
        chatId: "chat",
        writer: { write: (part) => writes.push(part) },
      },
      { memory: { add: mockAdd } }
    );

    return { writes, result: run(tools.commit_memory, { text }) };
  };

  const stored = { results: [{ id: "m1", memory: "x", metadata: { revision: 1 } }] };
  const added = (receipt?: unknown) =>
    mockAdd.mockResolvedValue({ data: stored, error: null, ...(receipt ? { receipt } : {}) });

  beforeEach(() => {
    mockAdd.mockClear();
    added();
  });

  test("stores only the text and asks the write itself to verify it", async () => {
    added({ store: "memory", id: "m1", timestamp: NOW, status: "verified" });
    const { result, writes } = commit("Prefers tea");

    expect(await result).toMatchObject({
      success: true,
      receipt: { status: "verified", id: "m1" },
    });
    expect((mockAdd.mock.calls[0] as unknown[])[1]).toMatchObject({
      messages: [{ role: "user", content: "Prefers tea" }],
      infer: false,
      verifyVerbatim: true,
    });
    expect((mockAdd.mock.calls[0] as any)[1].messages).toHaveLength(1);
    expect(writes.map((w) => w.type)).toEqual(["data-memoryCommitted"]);
  });

  test("is pending, with no filed chip, when the write's read-back is not confirmed", async () => {
    added({ store: "memory", id: "m1", timestamp: NOW, status: "pending", reason: "missing" });
    const { result, writes } = commit("Prefers tea");
    const body = await result;

    expect(body).toMatchObject({ status: "pending", receipt: { reason: "missing" } });
    expect(body).not.toHaveProperty("success");
    expect(writes).toEqual([]);
  });

  test("a write that returns no receipt never verifies or publishes a success chip", async () => {
    const { result, writes } = commit("Prefers tea");

    expect(await result).toMatchObject({ status: "pending", receipt: { reason: "unavailable" } });
    expect(writes).toEqual([]);
  });

  test("with receipts off the write is not asked to verify", async () => {
    process.env.WRITE_RECEIPTS_DISABLED = "true";
    const { result } = commit("Prefers tea");

    expect(await result).toMatchObject({ success: true });
    expect((mockAdd.mock.calls[0] as any)[1]).not.toHaveProperty("verifyVerbatim");
  });

  test("refuses filler without writing", async () => {
    expect(await commit("Recorded.").result).toMatchObject({ success: false, persisted: false });
    expect(mockAdd).not.toHaveBeenCalled();
  });
});

describe("rabbit hole writes", () => {
  function make(ownerAfterWrite: string | null, persist = true) {
    let session: RabbitHoleSession | null = null;
    const scheduleGeneration = mock(async (params: { serializedSession: string }) => {
      if (persist) session = JSON.parse(params.serializedSession);
    });
    const deps = {
      getSession: async () => ({ data: session, error: null }),
      getSessionOwnerId: async () => ownerAfterWrite,
      checkSpend: async () => ({ ok: true }),
      scheduleGeneration,
      newId: () => crypto.randomUUID(),
      now: () => NOW,
    } as unknown as RabbitHoleToolsetDeps;
    const tools = createRabbitHoleCreateTools({ sbUserId: "owner", deps });

    return { tools, scheduleGeneration };
  }

  const create = (tools: ReturnType<typeof make>["tools"]) =>
    run(tools.create_rabbit_hole, { query: "How do heaps work?" });

  test("verifies the node the same user can read", async () => {
    expect(await create(make("owner").tools)).toMatchObject({
      ok: true,
      receipt: { store: "rabbit_hole", status: "verified" },
    });
  });

  test("drops ok when the node is missing or someone else's", async () => {
    for (const [tools, reason] of [
      [make("owner", false).tools, "missing"],
      [make("stranger").tools, "unauthorized"],
    ] as const) {
      const result = await create(tools);

      expect(result).toMatchObject({ receipt: { status: "pending", reason } });
      expect(result).not.toHaveProperty("ok");
    }
  });

  test("refuses a placeholder query without scheduling", async () => {
    const { tools, scheduleGeneration } = make("owner");

    expect((await run(tools.create_rabbit_hole, { query: "TODO" })).ok).toBe(false);
    expect(scheduleGeneration).not.toHaveBeenCalled();
  });
});

describe("strata graph writes and the off switch", () => {
  test("a stub write never claims success", async () => {
    expect(await createKnowledgeNodeStub({ title: "Heaps", body: "Notes" })).toMatchObject({
      success: false,
      persisted: false,
    });
  });

  test("WRITE_RECEIPTS_DISABLED restores unverified writes", async () => {
    process.env.WRITE_RECEIPTS_DISABLED = "true";

    expect(writeReceiptInstructions()).toBe("");
    expect(await createKnowledgeNodeStub({ title: "Heaps", body: "Notes" })).toMatchObject({
      success: true,
    });
  });
});
