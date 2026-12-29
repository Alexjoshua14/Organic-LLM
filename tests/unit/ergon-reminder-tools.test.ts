import { afterEach, beforeEach, describe, expect, test } from "bun:test";

import { reminderTimeInstructions, resolveReminderTime } from "@/lib/ergon/reminder-time";
import { createErgonTicketTools } from "@/lib/llm/ergon-ticket-tools";
import {
  ERGON_TEST_OWNER,
  ERGON_TEST_STRANGER,
  installConnectedErgon,
  recordingErgonCalls,
  uninstallConnectedErgon,
} from "../helpers/ergon-connected";

const options = { toolCallId: "test", messages: [] };
const ZONE = "America/Los_Angeles";
/** Sunday 2026-12-13 00:00 local. */
const NOW = new Date("2026-12-13T08:00:00.000Z");
const now = () => NOW.getTime();

const saved = (input: unknown, overrides: Record<string, unknown> = {}) => {
  const { issue, remindAt, message } = input as Record<string, string>;

  return {
    id: "rem-1",
    issueId: "uuid",
    issue,
    remindAt,
    message: message ?? null,
    status: "pending",
    ...overrides,
  };
};

beforeEach(async () => {
  await installConnectedErgon();
});
afterEach(uninstallConnectedErgon);

describe("reminder times", () => {
  const resolve = (args: Partial<Parameters<typeof resolveReminderTime>[0]>) =>
    resolveReminderTime({ userTimeZone: ZONE, now: NOW, ...args });

  test("reads a wall time in the user's zone, on either side of daylight saving", () => {
    expect(resolve({ at: "2026-12-14T16:00" })).toMatchObject({
      ok: true,
      iso: "2026-12-15T00:00:00.000Z",
    });
    expect(resolve({ at: "2027-07-14T16:00" })).toMatchObject({
      ok: true,
      iso: "2027-07-14T23:00:00.000Z",
    });
    expect(resolve({ at: "2026-12-14T16:00", timeZone: "Europe/Berlin" })).toMatchObject({
      ok: true,
      iso: "2026-12-14T15:00:00.000Z",
    });
  });

  test("handles relative times and an explicit offset", () => {
    expect(resolve({ inMinutes: 2 * 24 * 60, userTimeZone: null })).toMatchObject({
      ok: true,
      iso: "2026-12-15T08:00:00.000Z",
      timeZone: null,
    });
    expect(resolve({ at: "2026-12-14T16:00:00Z" })).toMatchObject({
      ok: true,
      iso: "2026-12-14T16:00:00.000Z",
    });
  });

  test("skips nothing silently: gaps are rejected and repeats are reported", () => {
    expect(resolve({ at: "2027-03-14T02:30" })).toMatchObject({ ok: false });
    const repeated = resolve({ at: "2027-11-07T01:30" });

    expect(repeated).toMatchObject({ ok: true, iso: "2027-11-07T08:30:00.000Z" });
    expect(repeated.ok && repeated.note).toContain("twice");
  });

  test.each([
    { at: "2026-12-12T16:00" },
    { at: "2026-02-30T09:00" },
    { at: "tomorrow at 4pm" },
    { at: "2026-12-14T16:00-07:00" },
    { at: "2026-12-14T16:00", userTimeZone: null },
    { at: "2026-12-14T16:00", timeZone: "Pacific" },
    { at: "2026-12-14T16:00", timeZone: "+05:00" },
    { inMinutes: 0 },
    { inMinutes: -60 },
    { inMinutes: 10, at: "2026-12-14T16:00" },
    {},
  ])("rejects %p", (args) => {
    expect(resolve(args)).toMatchObject({ ok: false, error: expect.any(String) });
  });

  test("tells the model the zone and local day, or to ask", () => {
    expect(reminderTimeInstructions(ZONE, NOW)).toContain("Sunday, December 13, 2026");
    expect(reminderTimeInstructions(undefined, NOW)).toContain("unknown");
    expect(reminderTimeInstructions("not/a zone", NOW)).toContain("unknown");
  });
});

describe("Ergon reminder tools", () => {
  const connect = async (handler: (name: string, input: unknown) => unknown, clock = now) => {
    const { calls, callTool } = recordingErgonCalls(handler);
    const tools = await createErgonTicketTools(ERGON_TEST_OWNER, {
      callTool,
      userTimeZone: ZONE,
      now: clock,
    });

    return { calls, tools };
  };

  test("exist only with the connection and its write scope", async () => {
    expect(await createErgonTicketTools(ERGON_TEST_STRANGER)).toEqual({});

    await installConnectedErgon({ scopes: ["read"] });
    expect(await createErgonTicketTools(ERGON_TEST_OWNER)).toEqual({});

    const readOnly = await createErgonTicketTools(ERGON_TEST_OWNER, { readOnly: true });

    expect(readOnly).toHaveProperty("ergon_list_reminders");
    expect(readOnly).not.toHaveProperty("ergon_set_reminder");
    expect(readOnly).not.toHaveProperty("ergon_cancel_reminder");
  });

  test("creates a reminder and echoes Ergon's id and the absolute local time", async () => {
    const { calls, tools } = await connect((_, input) => saved(input));
    const result = await tools.ergon_set_reminder!.execute!(
      { issue: "COA-911", at: "2026-12-14T16:00" },
      options
    );

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      name: "save_issue_reminder",
      input: { issue: "COA-911", remindAt: "2026-12-15T00:00:00.000Z" },
    });
    expect(result).toMatchObject({
      ok: true,
      reminderId: "rem-1",
      ticket: "COA-911",
      remindAtUtc: "2026-12-15T00:00:00.000Z",
      timeZone: ZONE,
    });
    expect((result as { remindAtLocal: string }).remindAtLocal).toContain("Dec 14, 2026");
    expect((result as { remindAtLocal: string }).remindAtLocal).toContain("4:00");
    expect((result as { delivery: string }).delivery).toContain("does not wake");
  });

  test("makes no request without a ticket or with a past time", async () => {
    const { calls, tools } = await connect((_, input) => saved(input));

    for (const input of [
      { issue: " ", inMinutes: 5 },
      { issue: "COA-911", at: "2026-12-01T09:00" },
    ]) {
      expect(await tools.ergon_set_reminder!.execute!(input, options)).toMatchObject({ ok: false });
    }
    expect(calls).toHaveLength(0);
  });

  test("preserves seconds and milliseconds in a relative reminder and its receipt", async () => {
    const { calls, tools } = await connect(
      (_, input) => saved(input),
      () => now() + 59_987
    );
    const result = await tools.ergon_set_reminder!.execute!(
      { issue: "COA-911", inMinutes: 2 },
      options
    );

    const expected = "2026-12-13T08:02:59.987Z";

    expect(calls[0]?.input).toMatchObject({ remindAt: expected });
    expect(result).toMatchObject({ ok: true, remindAtUtc: expected });
  });

  test.each([
    ["an empty reply", () => ({})],
    ["another time", (input: unknown) => saved(input, { remindAt: "2027-01-01T00:00:00.000Z" })],
    ["a 1 ms mismatch", (input: unknown) => saved(input, { remindAt: "2026-12-13T09:00:00.001Z" })],
    ["a timeout", () => ({ error: "Ergon MCP did not respond: timeout" })],
  ])("does not claim a reminder after %s", async (_, reply) => {
    const { calls, tools } = await connect((_name, input) => reply(input));
    const result = await tools.ergon_set_reminder!.execute!(
      { issue: "COA-911", inMinutes: 60 },
      options
    );

    expect(result).toMatchObject({ ok: false, unconfirmed: true });
    expect(calls).toHaveLength(1);
  });

  test("says plainly when the workspace has no reminders", async () => {
    const { tools } = await connect((name) => ({
      error: `Ergon MCP did not respond: Unknown tool "${name}"`,
    }));

    for (const result of [
      await tools.ergon_set_reminder!.execute!({ issue: "COA-1", inMinutes: 5 }, options),
      await tools.ergon_list_reminders!.execute!({}, options),
      await tools.ergon_cancel_reminder!.execute!({ reminderId: "rem-1" }, options),
    ]) {
      expect(result).toMatchObject({ ok: false, code: "unsupported" });
    }
  });

  test("lists and cancels", async () => {
    const reminder = saved({ issue: "COA-911", remindAt: "2026-12-15T00:00:00.000Z" });
    const { calls, tools } = await connect((name) =>
      name === "list_issue_reminders" ? [reminder] : { ...reminder, status: "canceled" }
    );

    expect(await tools.ergon_list_reminders!.execute!({ issue: "COA-911" }, options)).toMatchObject(
      { ok: true, reminders: [{ reminderId: "rem-1", status: "pending" }] }
    );
    expect(
      await tools.ergon_cancel_reminder!.execute!({ reminderId: "rem-1" }, options)
    ).toMatchObject({ ok: true, status: "canceled" });
    expect(calls.map((call) => [call.name, call.input])).toEqual([
      ["list_issue_reminders", { issue: "COA-911" }],
      ["cancel_issue_reminder", { id: "rem-1" }],
    ]);
  });

  test("reschedules a pending reminder by id", async () => {
    const { calls, tools } = await connect((_, input) => saved(input, { id: "rem-9" }));
    const result = await tools.ergon_set_reminder!.execute!(
      { issue: "COA-914", inMinutes: 30, reminderId: "rem-9", message: "Ping" },
      options
    );

    expect(calls[0]).toMatchObject({
      name: "save_issue_reminder",
      input: {
        issue: "COA-914",
        id: "rem-9",
        message: "Ping",
        remindAt: "2026-12-13T08:30:00.000Z",
      },
    });
    expect(result).toMatchObject({ ok: true, reminderId: "rem-9" });
  });
});
