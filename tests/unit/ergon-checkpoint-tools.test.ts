import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import {
  CHECKPOINT_MAX_CHARS,
  composeCheckpoint,
  findSecret,
  parseCheckpoint,
} from "@/lib/ergon/checkpoint";
import { createErgonTicketTools } from "@/lib/llm/ergon-ticket-tools";
import {
  ERGON_TEST_OWNER,
  installConnectedErgon,
  recordingErgonCalls,
  uninstallConnectedErgon,
} from "../helpers/ergon-connected";

const options = { toolCallId: "test", messages: [] };
const AT = new Date("2026-12-13T08:00:00.000Z");

beforeEach(async () => {
  await installConnectedErgon();
});
afterEach(uninstallConnectedErgon);

/** A ticket's comment thread, shared by every toolset the way a real Ergon would be. */
function ticket() {
  const comments: Array<{ id: string; body: string; createdAt: string; author: string }> = [];
  const post = (body: string, author = "organic") => {
    const comment = {
      id: `c${comments.length + 1}`,
      body,
      createdAt: new Date(AT.getTime() + comments.length * 60_000).toISOString(),
      author,
    };

    comments.push(comment);

    return comment;
  };
  const handler = (name: string, input: unknown) => {
    if (name === "save_comment") return post((input as { body: string }).body);
    if (name === "list_comments") return { comments };

    return [];
  };

  return { comments, post, handler };
}

async function connect(handler: (name: string, input: unknown) => unknown) {
  const { calls, callTool } = recordingErgonCalls(handler);
  const tools = await createErgonTicketTools(ERGON_TEST_OWNER, {
    callTool,
    now: () => AT.getTime(),
  });

  return { calls, tools };
}

describe("checkpoint format", () => {
  test("round-trips every section", () => {
    const composed = composeCheckpoint(
      {
        goal: ["Ship reminders"],
        done: ["Read the brief", "Wrote\nthe tool"],
        inProgress: ["Tests"],
        next: ["Open the PR"],
        blockers: ["None"],
        links: ["branch t3/example", "PR #1"],
      },
      AT
    );

    expect(composed.ok).toBe(true);
    expect(composed.ok && parseCheckpoint(composed.body)).toEqual({
      goal: ["Ship reminders"],
      done: ["Read the brief", "Wrote the tool"],
      inProgress: ["Tests"],
      next: ["Open the PR"],
      blockers: ["None"],
      links: ["branch t3/example", "PR #1"],
    });
    expect(parseCheckpoint("A normal comment")).toBeNull();
  });

  test("enforces its length limits", () => {
    const long = "x".repeat(200);
    const full = Array.from({ length: 8 }, () => long);

    for (const input of [{}, { done: [`${long}y`] }, { done: [...full, "ninth"] }]) {
      expect(composeCheckpoint(input, AT)).toMatchObject({ ok: false });
    }

    const tooLong = composeCheckpoint({ done: full, next: full }, AT);

    expect(tooLong).toMatchObject({ ok: false });
    expect(!tooLong.ok && tooLong.error).toContain(String(CHECKPOINT_MAX_CHARS));
  });

  test.each([
    `Authorization: Bearer ${"a1".repeat(12)}`,
    `ghp_${"a".repeat(36)}`,
    `github_pat_${"a".repeat(30)}`,
    `key sk-proj-${"a".repeat(24)}`,
    "postgres://user:hunter22@db.example.com/x",
    "password: hunter2222",
    "see https://claude.ai/code/session_abc123",
    "-----BEGIN PRIVATE KEY-----",
  ])("refuses to store %p", (value) => {
    const composed = composeCheckpoint({ done: [value] }, AT);

    expect(composed.ok).toBe(false);
    expect(JSON.stringify(composed)).not.toContain(value);
  });

  test("does not mistake ordinary progress notes for secrets", () => {
    expect(
      findSecret("Fixed the task-scheduler token refresh in lib/llm/ergon-config.ts (abc1234)")
    ).toBeNull();
  });
});

describe("resuming from a ticket", () => {
  test("a fresh toolset continues from the last checkpoint after an interruption", async () => {
    const thread = ticket();
    const first = await connect(thread.handler);

    await first.tools.ergon_save_checkpoint!.execute!(
      { issue: "COA-916", goal: "Three steps", next: ["one", "two", "three"] },
      options
    );
    await first.tools.ergon_save_checkpoint!.execute!(
      { issue: "COA-916", goal: "Three steps", done: ["one"], next: ["two", "three"] },
      options
    );
    thread.post("Please also update the docs.", "owner");

    // The first orchestrator stops here. Another one starts with nothing but the ticket id.
    const second = await connect(thread.handler);
    const resumed = await second.tools.ergon_resume_checkpoint!.execute!(
      { issue: "COA-916" },
      options
    );

    expect(resumed).toMatchObject({
      ok: true,
      checkpoint: { commentId: "c2", done: ["one"], next: ["two", "three"] },
      commentsSince: [{ author: "owner", body: "Please also update the docs." }],
      reminders: [],
    });
    expect(second.calls.map((call) => call.name).sort()).toEqual([
      "list_comments",
      "list_issue_reminders",
    ]);
  });

  test("reports a ticket with no checkpoint, and reminders it cannot read", async () => {
    const { tools } = await connect((name) =>
      name === "list_comments" ? { comments: [] } : { error: "Unknown tool" }
    );

    expect(
      await tools.ergon_resume_checkpoint!.execute!({ issue: "COA-1" }, options)
    ).toMatchObject({ ok: true, checkpoint: null, reminders: "unavailable" });
  });

  test("surfaces pending reminders on resume and omits canceled ones", async () => {
    const body = composeCheckpoint({ done: ["one"], next: ["two"] }, AT);
    expect(body.ok).toBe(true);
    const { tools } = await connect((name) =>
      name === "list_comments"
        ? {
            comments: [
              {
                id: "c1",
                body: body.ok ? body.body : "",
                createdAt: AT.toISOString(),
                author: "organic",
              },
            ],
          }
        : [
            {
              id: "rem-1",
              issue: "COA-916",
              remindAt: "2026-12-15T00:00:00.000Z",
              status: "pending",
              message: "Continue",
            },
            {
              id: "rem-2",
              issue: "COA-916",
              remindAt: "2026-12-14T00:00:00.000Z",
              status: "canceled",
            },
          ]
    );

    expect(
      await tools.ergon_resume_checkpoint!.execute!({ issue: "COA-916" }, options)
    ).toMatchObject({
      ok: true,
      reminders: [{ reminderId: "rem-1", status: "pending", message: "Continue" }],
    });
  });

  test("fails rather than reporting an empty ticket when comments cannot be read", async () => {
    const { tools } = await connect(() => ({ error: "Error: Issue not found" }));

    expect(
      await tools.ergon_resume_checkpoint!.execute!({ issue: "COA-1" }, options)
    ).toMatchObject({ ok: false });
  });

  test("makes no request for an empty ticket id", async () => {
    const { calls, tools } = await connect(() => ({}));

    expect(
      await tools.ergon_save_checkpoint!.execute!({ issue: "  ", done: ["one"] }, options)
    ).toMatchObject({ ok: false });
    expect(
      await tools.ergon_resume_checkpoint!.execute!({ issue: " " }, options)
    ).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
  });

  test("writes nothing when the checkpoint is refused, and does not claim an unconfirmed one", async () => {
    const { calls, tools } = await connect(() => ({}));

    await tools.ergon_save_checkpoint!.execute!(
      { issue: "COA-1", done: [`ghp_${"a".repeat(36)}`] },
      options
    );
    expect(calls).toHaveLength(0);
    expect(
      await tools.ergon_save_checkpoint!.execute!({ issue: "COA-1", done: ["one"] }, options)
    ).toMatchObject({ ok: false, unconfirmed: true });
  });
});
