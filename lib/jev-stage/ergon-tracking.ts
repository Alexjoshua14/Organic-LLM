import { z } from "zod";

export const MAX_TRACKED_TICKETS = 5;
export const ERGON_TRACKING_POLL_MS = 60_000;
export const ERGON_TRACKING_DURATION = "Tracking lasts while this Stage page is open.";

export const ErgonTicketId = z.string().regex(/^[A-Za-z][A-Za-z0-9-]*-\d+$/).max(64);

export const TrackedErgonTicketSchema = z.object({
  id: ErgonTicketId,
  title: z.string().max(250),
  status: z.string().max(100),
  url: z.url().max(2048),
});

export const TrackedErgonTicketsSchema = z.array(TrackedErgonTicketSchema).max(MAX_TRACKED_TICKETS);

export const ErgonTrackingChangeSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("track"), ticket: TrackedErgonTicketSchema }),
  z.object({ action: z.literal("stop"), url: z.url().max(2048) }),
]);

export type TrackedErgonTicket = z.infer<typeof TrackedErgonTicketSchema>;
export type ErgonTrackingChange = z.infer<typeof ErgonTrackingChangeSchema>;
export type ErgonTrackingSession = {
  tickets: TrackedErgonTicket[];
  onChange: (change: ErgonTrackingChange) => void;
};

export function applyErgonTrackingChange(tickets: TrackedErgonTicket[], change: ErgonTrackingChange) {
  if (change.action === "stop") return tickets.filter(({ url }) => url !== change.url);
  if (tickets.some(({ url }) => url === change.ticket.url) || tickets.length >= MAX_TRACKED_TICKETS)
    return tickets;

  return [...tickets, change.ticket];
}
