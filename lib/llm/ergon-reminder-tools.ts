import "server-only";

import { tool } from "ai";
import { z } from "zod";

import { formatInTimeZone, parseTimeZone, resolveReminderTime } from "@/lib/ergon/reminder-time";

/** One authorized Ergon MCP call, as built by `createErgonTicketTools`. */
export type ErgonCall = (name: string, input: unknown) => Promise<unknown>;

export type ReminderToolOptions = {
  userTimeZone?: string | null;
  now?: () => Date;
};

const REMINDER_LIST_LIMIT = 50;

/** What delivery really does (COA-611): an inbox item, never a new chat turn. */
export const REMINDER_DELIVERY =
  "Delivered to the Ergon inbox (and by email if Ergon has it set up). It does not wake, message or resume this conversation.";

const UNSUPPORTED = {
  ok: false as const,
  code: "unsupported" as const,
  error:
    "The connected Ergon workspace does not offer ticket reminders, so nothing was scheduled or changed.",
};

export function errorOf(result: unknown): string | null {
  if (!result || typeof result !== "object" || !("error" in result)) return null;

  return String((result as { error: unknown }).error);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** A reminder as Ergon returned it, or null when the shape does not prove one exists. */
export function readReminder(value: unknown, timeZone: string | null) {
  const record = asRecord(value);
  const { id, remindAt, status } = record;

  if (typeof id !== "string" || !id || typeof remindAt !== "string") return null;
  if (!Number.isFinite(Date.parse(remindAt)) || typeof status !== "string") return null;

  return {
    reminderId: id,
    ticket: typeof record.issue === "string" ? record.issue : null,
    status,
    remindAtUtc: new Date(remindAt).toISOString(),
    remindAtLocal: formatInTimeZone(remindAt, timeZone ?? "UTC"),
    message: typeof record.message === "string" ? record.message : null,
  };
}

/** A definite refusal from Ergon is safe to report; anything else may or may not have landed. */
function failedWrite(error: string, verify: string) {
  if (/unknown tool/i.test(error)) return UNSUPPORTED;
  if (error.startsWith("Error:")) return { ok: false as const, error };

  return { ok: false as const, unconfirmed: true as const, error: `${error} ${verify}` };
}

export function createErgonReminderReadTools(call: ErgonCall, options: ReminderToolOptions = {}) {
  return {
    ergon_list_reminders: tool({
      description:
        "List Ergon ticket reminders, pending by default. Pass issue to see one ticket's; includeHistory adds delivered and canceled ones.",
      inputSchema: z.object({
        issue: z.string().optional().describe("Ticket identifier, e.g. COA-123"),
        includeHistory: z.boolean().optional(),
      }),
      execute: async ({ issue, includeHistory }) => {
        const result = await call("list_issue_reminders", {
          ...(issue?.trim() ? { issue: issue.trim() } : {}),
          ...(includeHistory ? { includeHistory: true } : {}),
        });
        const error = errorOf(result);

        if (error !== null) {
          return /unknown tool/i.test(error) ? UNSUPPORTED : { ok: false, error };
        }
        if (!Array.isArray(result)) {
          return { ok: false, error: "Ergon returned no readable reminder list." };
        }

        const zone = parseTimeZone(options.userTimeZone);
        const reminders = result.flatMap((value) => readReminder(value, zone) ?? []);

        return {
          ok: true,
          reminders: reminders.slice(0, REMINDER_LIST_LIMIT),
          truncated: reminders.length > REMINDER_LIST_LIMIT,
          timeZone: zone ?? "UTC",
          fetchedAt: (options.now?.() ?? new Date()).toISOString(),
        };
      },
    }),
  };
}

export function createErgonReminderWriteTools(call: ErgonCall, options: ReminderToolOptions = {}) {
  return {
    ergon_set_reminder: tool({
      description: `Schedule a one-time reminder on an Ergon ticket, only when the user asks for one or for a follow-up on work you are tracking. A ticket is required. Pass either at (the local wall time, YYYY-MM-DDTHH:mm, no offset) or inMinutes (for "in 3 hours" or "in 2 days"). Pass reminderId to move a pending reminder. ${REMINDER_DELIVERY}`,
      inputSchema: z.object({
        issue: z.string().describe("Ticket identifier, e.g. COA-123"),
        at: z
          .string()
          .optional()
          .describe("Local wall time YYYY-MM-DDTHH:mm in the user's time zone"),
        inMinutes: z.number().int().optional().describe("Minutes from now; instead of at"),
        timeZone: z
          .string()
          .optional()
          .describe("IANA zone; only when the user names one or theirs is unknown"),
        message: z.string().max(2000).optional(),
        reminderId: z.string().optional().describe("Pending reminder to reschedule"),
      }),
      execute: async ({ issue, at, inMinutes, timeZone, message, reminderId }) => {
        const ticket = issue.trim();

        if (!ticket) {
          return {
            ok: false,
            error:
              "A reminder needs a ticket; reminders without one are not supported. Ask which ticket to use, or offer to create one.",
          };
        }

        const when = resolveReminderTime({
          at,
          inMinutes,
          timeZone,
          userTimeZone: options.userTimeZone,
          now: options.now?.() ?? new Date(),
        });

        if (!when.ok) return when;

        const result = await call("save_issue_reminder", {
          issue: ticket,
          remindAt: when.iso,
          ...(message?.trim() ? { message: message.trim() } : {}),
          ...(reminderId?.trim() ? { id: reminderId.trim() } : {}),
        });
        const error = errorOf(result);
        const verify = `List reminders for ${ticket} before trying again, so it isn't scheduled twice.`;

        if (error !== null) return failedWrite(error, verify);

        const saved = readReminder(result, when.timeZone);

        if (
          !saved ||
          saved.status !== "pending" ||
          Date.parse(saved.remindAtUtc) !== Date.parse(when.iso)
        ) {
          return {
            ok: false,
            unconfirmed: true,
            error: `Ergon did not confirm the reminder. ${verify}`,
          };
        }

        return {
          ok: true,
          ...saved,
          timeZone: when.timeZone ?? "UTC",
          ...(when.note ? { note: when.note } : {}),
          delivery: REMINDER_DELIVERY,
        };
      },
    }),
    ergon_cancel_reminder: tool({
      description:
        "Cancel a pending Ergon reminder by the reminderId from ergon_set_reminder or ergon_list_reminders.",
      inputSchema: z.object({ reminderId: z.string() }),
      execute: async ({ reminderId }) => {
        const id = reminderId.trim();

        if (!id) return { ok: false, error: "A reminderId is required." };

        const result = await call("cancel_issue_reminder", { id });
        const error = errorOf(result);
        const verify = "List reminders to check whether it is still pending.";

        if (error !== null) return failedWrite(error, verify);

        const canceled = readReminder(result, parseTimeZone(options.userTimeZone));

        return canceled?.status === "canceled" && canceled.reminderId === id
          ? { ok: true, ...canceled }
          : { ok: false, unconfirmed: true, error: `Ergon did not confirm it. ${verify}` };
      },
    }),
  };
}
