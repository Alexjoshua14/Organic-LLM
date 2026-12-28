import { z } from "zod";

export const MAX_TRACKED_TICKETS = 5;
export const ERGON_TRACKING_POLL_MS = 60_000;
export const ERGON_TRACKING_DURATION = "Tracking lasts while this Stage page is open.";

export const ErgonTicketId = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9-]*-\d+$/)
  .max(64);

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

export function applyErgonTrackingChange(
  tickets: TrackedErgonTicket[],
  change: ErgonTrackingChange
) {
  if (change.action === "stop") return tickets.filter(({ url }) => url !== change.url);
  if (tickets.some(({ url }) => url === change.ticket.url) || tickets.length >= MAX_TRACKED_TICKETS)
    return tickets;

  return [...tickets, change.ticket];
}

// Explicit watches stay capped at five. A displayed board can contain sixty rows.
export const MAX_DISPLAYED_TICKETS = 60;
export const TicketWindowSchema = z
  .object({
    updatedWithinMinutes: z.number().int().min(1).max(10080),
    project: z.string().max(120).optional(),
    state: z.string().max(100).optional(),
    query: z.string().max(240).optional(),
    assignee: z.string().max(120).optional(),
    limit: z.number().int().min(1).max(MAX_DISPLAYED_TICKETS).optional(),
  })
  .strict();
export type TicketWindow = z.infer<typeof TicketWindowSchema>;

export function windowInput({ updatedWithinMinutes, ...filters }: TicketWindow) {
  return { ...filters, limit: filters.limit ?? 25, updatedAt: `-PT${updatedWithinMinutes}M` };
}
