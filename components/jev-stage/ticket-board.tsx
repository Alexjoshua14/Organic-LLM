"use client";

import type { ReactNode } from "react";
import type { StageTicket } from "@/lib/jev-stage/ergon-ticket";
import type { ErgonAction } from "@/components/chat/gen-ui/ergon/actions";

import { TicketDetails } from "./ticket-details";

import {
  ErgonActionsContext,
  ErgonTicketDetailsContext,
} from "@/components/chat/gen-ui/ergon/actions";
import { ErgonTicketId } from "@/lib/jev-stage/ergon-tracking";

export function TicketBoard({
  tickets,
  send,
  children,
}: {
  tickets: ReadonlyMap<string, StageTicket>;
  send: (text: string) => Promise<boolean>;
  children: ReactNode;
}) {
  function act(action: ErgonAction) {
    if (action.type !== "complete" && action.type !== "move") return;
    const { item } = action;

    if (item.source !== "ticket" || !ErgonTicketId.safeParse(item.id).success) return;

    // Use the normal turn and approval card. Never send a generated title as instructions.
    const state = action.type === "complete" ? "Done" : action.to;

    void send(
      `Propose changing Ergon ticket ${item.id} to ${state}. Ask for approval before applying it.`
    );
  }

  return (
    <ErgonActionsContext.Provider value={act}>
      <ErgonTicketDetailsContext.Provider
        value={(item) => <TicketDetails item={item} ticket={tickets.get(item.id.toUpperCase())} />}
      >
        {children}
      </ErgonTicketDetailsContext.Provider>
    </ErgonActionsContext.Provider>
  );
}
