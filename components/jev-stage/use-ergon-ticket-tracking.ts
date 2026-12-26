"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { stageRequest } from "@/components/stage/use-stage";
import {
  applyErgonTrackingChange,
  ERGON_TRACKING_POLL_MS,
  MAX_TRACKED_TICKETS,
  TrackedErgonTicketsSchema,
  type ErgonTrackingChange,
  type TrackedErgonTicket,
} from "@/lib/jev-stage/ergon-tracking";

const NO_TICKETS: readonly TrackedErgonTicket[] = [];

export function useErgonTicketTracking({
  displayedTickets = NO_TICKETS,
  onTrackedStatusChange,
}: {
  displayedTickets?: readonly TrackedErgonTicket[];
  onTrackedStatusChange?: (previous: TrackedErgonTicket, next: TrackedErgonTicket) => void;
} = {}) {
  const trackedTickets = useRef<TrackedErgonTicket[]>([]);
  const [trackingRevision, setTrackingRevision] = useState(0);
  const [latestByUrl, setLatestByUrl] = useState<ReadonlyMap<string, TrackedErgonTicket>>(
    () => new Map()
  );
  const updateTracking = useCallback((change: ErgonTrackingChange) => {
    trackedTickets.current = applyErgonTrackingChange(trackedTickets.current, change);
    setTrackingRevision((revision) => revision + 1);
  }, []);
  const clearTracking = useCallback(() => {
    trackedTickets.current = [];
    setTrackingRevision((revision) => revision + 1);
    setLatestByUrl(new Map());
  }, []);

  useEffect(() => {
    if (!trackedTickets.current.length && !displayedTickets.length) return;

    const abort = new AbortController();
    let timer: number;

    async function poll() {
      const manual = trackedTickets.current;
      const watched = new Map([...displayedTickets, ...manual].map((ticket) => [ticket.url, ticket]));
      const ids = [...new Set([...watched.values()].map(({ id }) => id))];
      const latest = new Map<string, TrackedErgonTicket>();

      try {
        for (let index = 0; index < ids.length; index += MAX_TRACKED_TICKETS) {
          const result = await stageRequest<{ tickets: unknown }>("/api/prototypes/jev-stage/tracking", {
            method: "POST",
            body: JSON.stringify({ ids: ids.slice(index, index + MAX_TRACKED_TICKETS) }),
            signal: abort.signal,
          });
          const parsed = TrackedErgonTicketsSchema.safeParse(result.tickets);

          if (abort.signal.aborted || !parsed.success) return;
          for (const ticket of parsed.data) {
            if (watched.has(ticket.url)) latest.set(ticket.url, ticket);
          }
        }

        if (latest.size) {
          const changes: Array<[TrackedErgonTicket, TrackedErgonTicket]> = [];

          trackedTickets.current = trackedTickets.current.map((previous) => {
            const ticket = manual.includes(previous) ? latest.get(previous.url) : undefined;

            if (!ticket) return previous;
            if (previous.status !== ticket.status) changes.push([previous, ticket]);

            return ticket;
          });
          setLatestByUrl(latest);
          for (const [previous, ticket] of changes) onTrackedStatusChange?.(previous, ticket);
        }
      } catch {
        // Keep the last known status and retry at the normal cadence.
      } finally {
        if (!abort.signal.aborted) timer = window.setTimeout(poll, ERGON_TRACKING_POLL_MS);
      }
    }

    timer = window.setTimeout(poll, ERGON_TRACKING_POLL_MS);

    return () => {
      abort.abort();
      window.clearTimeout(timer);
    };
  }, [displayedTickets, onTrackedStatusChange, trackingRevision]);

  return { trackedTickets, latestByUrl, updateTracking, clearTracking };
}
