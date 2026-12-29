import type { UIMessage } from "ai";

import { describe, expect, test } from "bun:test";

import { resolveConnectorActivity } from "@/lib/chat/connector-activity";
import { groupConnectorActivity } from "@/lib/chat/connector-activity-groups";

describe("connector activity", () => {
  test("uses the action verb and only stable input for a live Ergon call", () => {
    const call = { toolName: "ergon_save_issue", input: { id: "ATLAS-4" } };

    expect(resolveConnectorActivity({ ...call, state: "input-streaming" })).toMatchObject({
      connector: { id: "ergon", name: "Ergon" },
      verb: "Writing",
      status: "preparing",
      write: true,
      summary: "Writing an issue…",
    });
    expect(resolveConnectorActivity({ ...call, state: "input-available" })).toMatchObject({
      verb: "Updating",
      status: "running",
      summary: "Updating ATLAS-4…",
    });
    expect(
      resolveConnectorActivity({
        toolName: "ergon_save_issue",
        input: { title: "Index the map cabinet" },
        state: "input-available",
      })
    ).toMatchObject({ verb: "Creating", summary: "Creating an issue…" });
    expect(
      resolveConnectorActivity({
        toolName: "ergon_get_issue",
        input: { id: "ATLAS-4" },
        state: "input-available",
      })
    ).toMatchObject({ verb: "Reading", write: false, summary: "Reading ATLAS-4…" });
  });

  test("reports the returned issue count and preserves only usable ticket links", () => {
    const output = {
      hasNextPage: true,
      issues: [
        { id: "ATLAS-4", url: "https://example.com/issue/ATLAS-4", title: "Map cabinet" },
        { id: "ATLAS-5", url: "javascript:alert(1)" },
        { identifier: "ATLAS-6", url: "/issue/ATLAS-6" },
      ],
    };

    expect(
      resolveConnectorActivity({
        toolName: "ergon_list_issues",
        input: { project: "Atlas" },
        state: "output-available",
        output,
      })
    ).toMatchObject({
      verb: "Listing",
      status: "done",
      write: false,
      summary: "Listed 3 issues in Atlas",
      tickets: [
        { id: "ATLAS-4", url: "https://example.com/issue/ATLAS-4", title: "Map cabinet" },
        { id: "ATLAS-5", url: undefined },
        { id: "ATLAS-6", url: undefined },
      ],
      details: ["More results are available in Ergon."],
    });
    expect(
      resolveConnectorActivity({
        toolName: "ergon_list_issues",
        input: { query: "map" },
        state: "output-available",
        output: { issues: [] },
      })
    ).toMatchObject({
      verb: "Searching",
      summary: "Found 0 issues",
      details: ["Search query “map”"],
    });
  });

  test("shows create, update and comment receipts from existing tool results", () => {
    const output = {
      id: "ATLAS-4",
      url: "https://example.com/issue/ATLAS-4",
      title: "Index the map cabinet",
      status: "Done",
    };
    const call = { toolName: "ergon_save_issue", state: "output-available", output } as const;

    expect(resolveConnectorActivity({ ...call, input: { title: output.title } })).toMatchObject({
      write: true,
      status: "done",
      summary: "Created ATLAS-4",
      ticket: { id: output.id, url: output.url },
    });
    expect(resolveConnectorActivity(call)).toMatchObject({ summary: "Saved ATLAS-4" });
    expect(resolveConnectorActivity({ ...call, input: { id: "ATLAS-4" } })).toMatchObject({
      summary: "Updated ATLAS-4",
      details: ["Index the map cabinet", "Issue status · Done"],
    });
    expect(
      resolveConnectorActivity({
        toolName: "ergon_save_comment",
        state: "output-available",
        input: { issueId: "ATLAS-4" },
        output: { id: "comment-uuid", body: "Ready for review." },
      })
    ).toMatchObject({
      verb: "Commenting",
      summary: "Commented on ATLAS-4",
      ticket: { id: "ATLAS-4", url: undefined },
      details: ["Ready for review."],
    });
  });

  test("recognizes SDK errors and failures returned as ordinary outputs", () => {
    const call = { toolName: "ergon_save_comment", input: { issueId: "ATLAS-4" } };

    for (const failure of [
      { state: "output-error", errorText: "Connection lost." },
      { state: "output-available", output: { error: "Connection lost." } },
    ] as const) {
      expect(resolveConnectorActivity({ ...call, ...failure })).toMatchObject({
        status: "failed",
        summary: "Couldn’t comment on ATLAS-4",
        details: ["Connection lost."],
      });
    }
  });

  test("leaves local personal tasks and unregistered tools on their existing surface", () => {
    for (const toolName of ["manage_tasks", "kanban_board", "github_read_file", "ergon_unknown"]) {
      expect(resolveConnectorActivity({ toolName, state: "input-available" })).toBeNull();
    }
  });

  test("summarizes reminders and checkpoints, including an unconfirmed write", () => {
    expect(
      resolveConnectorActivity({
        toolName: "ergon_set_reminder",
        state: "output-available",
        input: { issue: "COA-914", at: "2026-12-14T16:00" },
        output: {
          ok: true,
          reminderId: "rem-1",
          remindAtLocal: "Mon, Dec 14, 2026, 4:00 PM PST",
        },
      })
    ).toMatchObject({
      write: true,
      status: "done",
      summary: "Set a reminder on COA-914",
      details: ["Mon, Dec 14, 2026, 4:00 PM PST"],
    });
    expect(
      resolveConnectorActivity({
        toolName: "ergon_save_checkpoint",
        state: "output-available",
        input: { issue: "COA-916", done: ["one"] },
        output: { ok: false, unconfirmed: true, error: "timeout" },
      })
    ).toMatchObject({
      write: true,
      status: "unconfirmed",
      summary: expect.stringContaining("COA-916"),
    });
    expect(
      resolveConnectorActivity({
        toolName: "ergon_resume_checkpoint",
        state: "output-available",
        input: { issue: "COA-916" },
        output: { ok: true, issue: "COA-916", checkpoint: null },
      })
    ).toMatchObject({
      write: false,
      status: "done",
      summary: "Read COA-916",
      ticket: { id: "COA-916" },
    });
    expect(
      resolveConnectorActivity({
        toolName: "ergon_list_reminders",
        state: "output-available",
        input: { issue: "COA-914" },
        output: { ok: true, reminders: [{ reminderId: "rem-1" }] },
      })
    ).toMatchObject({
      write: false,
      status: "done",
      summary: "Listed 1 reminder",
    });
  });
});

describe("connector grouping", () => {
  test("keeps one group across steps, thinking and lookups, and breaks at prose and other tools", () => {
    const first = {
      type: "tool-ergon_list_issues",
      toolCallId: "list",
      state: "output-available",
      input: {},
      output: { issues: [] },
    } as const;
    const second = {
      type: "dynamic-tool",
      toolName: "ergon_save_issue",
      toolCallId: "save",
      state: "input-available",
      input: { title: "Mount the star chart" },
    } as const;
    const parts: UIMessage["parts"] = [
      first,
      { type: "step-start" },
      second,
      { type: "text", text: "I checked the tracker." },
      { ...first, toolCallId: "after-text" },
      { type: "reasoning", text: "Checking related work" },
      { ...first, toolCallId: "after-reasoning" },
      { ...first, type: "tool-search_memories", toolCallId: "memory" },
      { ...first, toolCallId: "after-memory" },
      { ...first, type: "tool-github_read_file", toolCallId: "github" },
      { ...second, toolCallId: "after-github" },
    ];
    const { groupsByStartIndex, foldedIndices } = groupConnectorActivity(parts);

    expect([...groupsByStartIndex.keys()]).toEqual([0, 4, 10]);
    expect(groupsByStartIndex.get(0)?.map(({ callId }) => callId)).toEqual(["list", "save"]);
    expect(groupsByStartIndex.get(4)?.map(({ callId }) => callId)).toEqual([
      "after-text",
      "after-reasoning",
      "after-memory",
    ]);
    expect([...foldedIndices]).toEqual([2, 6, 8]);
  });

  test("includes stored legacy parts using the original call identity", () => {
    const legacy = {
      type: "tool-invocation",
      toolName: "ergon_save_issue",
      toolInvocationId: "legacy",
      state: "result",
      args: { id: "ATLAS-4" },
      result: { id: "ATLAS-4" },
    };

    const { groupsByStartIndex } = groupConnectorActivity([
      legacy,
    ] as unknown as UIMessage["parts"]);

    expect(groupsByStartIndex.get(0)).toMatchObject([
      { callId: "legacy", status: "done", summary: "Updated ATLAS-4" },
    ]);
  });
});

describe("calls that never reported back", () => {
  test("a write still pending after its reply ended is not confirmed, not running", () => {
    const pending = {
      toolName: "ergon_save_comment",
      state: "input-available" as const,
      input: { issueId: "COA-827", body: "Both defaults confirmed." },
    };

    expect(resolveConnectorActivity(pending)?.status).toBe("running");
    const ended = resolveConnectorActivity({ ...pending, streamEnded: true });

    expect(ended?.status).toBe("unconfirmed");
    expect(ended?.summary).toContain("not confirmed");
    expect(ended?.details.join(" ")).toContain("Check Ergon before retrying");
  });

  test("an agent run is started only when Ergon returns a run id", () => {
    const base = {
      toolName: "ergon_start_agent_run",
      state: "output-available" as const,
      input: { issue: "COA-827" },
    };

    expect(resolveConnectorActivity({ ...base, output: {} })?.status).toBe("unconfirmed");
    expect(resolveConnectorActivity({ ...base, output: { output: "ok" } })?.status).toBe(
      "unconfirmed"
    );
    const started = resolveConnectorActivity({ ...base, output: { runId: "run_123" } });

    expect(started?.status).toBe("done");
    expect(started?.details).toContain("Run run_123");
  });
});
