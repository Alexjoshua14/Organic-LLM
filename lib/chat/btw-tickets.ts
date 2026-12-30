import type { TicketQuickViewResult } from "@/lib/chat/ergon-ticket-quick-view-types";

import { getToolName, isToolUIPart, type UIMessage } from "ai";

/** The two lookups a `/btw` side thread has. Shared by the server tools and the panel. */
export const SHOW_TICKET_TOOL = "show_ticket";
export const FIND_TICKETS_TOOL = "find_tickets";

/** A ticket the side thread opened beside the chat. */
export type SideTicket = Extract<TicketQuickViewResult, { ok: true }>;

export type BtwTicketCall =
  | { callId: string; state: "running"; label: string }
  | { callId: string; state: "opened"; ticket: SideTicket }
  | { callId: string; state: "failed"; message: string };

const LOOKUP_FAILED = "Couldn’t load this ticket from Ergon.";

/** What the side thread's ticket lookups are doing, in call order. Finished searches are left out. */
export function btwTicketCalls(message: UIMessage): BtwTicketCall[] {
  return message.parts.flatMap((part): BtwTicketCall[] => {
    if (!isToolUIPart(part)) return [];
    const { toolCallId: callId } = part;
    const showing = getToolName(part) === SHOW_TICKET_TOOL;

    if (part.state === "input-streaming" || part.state === "input-available") {
      return [{ callId, state: "running", label: showing ? "Opening ticket" : "Searching Ergon" }];
    }
    if (!showing) return [];
    if (part.state !== "output-available") {
      return [{ callId, state: "failed", message: LOOKUP_FAILED }];
    }
    const result = part.output as TicketQuickViewResult;

    return result.ok
      ? [{ callId, state: "opened", ticket: result }]
      : [{ callId, state: "failed", message: result.message }];
  });
}

/** The ticket most recently opened, with its call: each call opens the ticket once. */
export function latestOpenedTicket(messages: readonly UIMessage[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const opened = btwTicketCalls(messages[index]!).findLast((call) => call.state === "opened");

    if (opened) return opened;
  }

  return null;
}
