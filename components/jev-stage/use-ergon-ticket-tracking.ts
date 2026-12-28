"use client";

import type { TicketReading } from "@/lib/jev-stage/live-tickets";

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";

import { stageRequest } from "@/components/stage/use-stage";
import {
  applyErgonTrackingChange,
  ERGON_TRACKING_POLL_MS,
  MAX_DISPLAYED_TICKETS,
  type ErgonTrackingChange,
  type TrackedErgonTicket,
  type TicketWindow,
} from "@/lib/jev-stage/ergon-tracking";
import { StageTicketSchema } from "@/lib/jev-stage/ergon-ticket";

const ResponseSchema = z.object({
  tickets: z.array(StageTicketSchema),
  windows: z.array(z.array(z.string())).default([]),
});
const MAX_BACKOFF_MS = 8 * ERGON_TRACKING_POLL_MS;

export function useErgonTicketTracking({
  displayedTickets = [],
  displayedIds = [],
  queries = [],
  onTrackedStatusChange,
}: {
  displayedTickets?: readonly TrackedErgonTicket[];
  displayedIds?: readonly string[];
  queries?: readonly TicketWindow[];
  onTrackedStatusChange?: (previous: TrackedErgonTicket, next: TrackedErgonTicket) => void;
} = {}) {
  const trackedTickets = useRef<TrackedErgonTicket[]>([]);
  const [trackingRevision, setTrackingRevision] = useState(0);
  const [latestByUrl, setLatestByUrl] = useState<ReadonlyMap<string, TrackedErgonTicket>>(
    () => new Map()
  );
  const [reading, setReading] = useState<TicketReading>();
  const [failedSince, setFailedSince] = useState<number>();
  const updateTracking = useCallback((change: ErgonTrackingChange) => {
    trackedTickets.current = applyErgonTrackingChange(trackedTickets.current, change);
    setTrackingRevision((revision) => revision + 1);
  }, []);
  const clearTracking = useCallback(() => {
    trackedTickets.current = [];
    setTrackingRevision((revision) => revision + 1);
    setLatestByUrl(new Map());
    setReading(undefined);
  }, []);

  const visible = [
    ...new Set(
      [...displayedIds, ...displayedTickets.map((t) => t.id)].map((id) => id.toUpperCase())
    ),
  ]
    .sort()
    .slice(0, MAX_DISPLAYED_TICKETS);
  const requestKey = JSON.stringify({
    ids: visible,
    queries: [...new Map(queries.map((q) => [JSON.stringify(q), q])).values()],
  });

  useEffect(() => {
    const request: { ids: string[]; queries: TicketWindow[] } = JSON.parse(requestKey);
    const manual = trackedTickets.current;
    const ids = [...new Set([...request.ids, ...manual.map((ticket) => ticket.id.toUpperCase())])];

    setFailedSince(undefined);
    if (!ids.length && !request.queries.length) {
      setReading(undefined);
      setLatestByUrl(new Map());

      return;
    }
    let timer: number | undefined;
    let pending: AbortController | undefined;
    let delay = ERGON_TRACKING_POLL_MS;
    const paused = () => document.hidden || !navigator.onLine;

    async function poll() {
      if (paused() || pending) return;
      const abort = new AbortController();

      pending = abort;
      try {
        const result = ResponseSchema.parse(
          await stageRequest<unknown>("/api/prototypes/jev-stage/tracking", {
            method: "POST",
            body: JSON.stringify({ ids, queries: request.queries }),
            signal: abort.signal,
          })
        );

        if (abort.signal.aborted) return;
        const latest = new Map(result.tickets.map((ticket) => [ticket.url, ticket]));
        const byId = new Map(result.tickets.map((ticket) => [ticket.id, ticket]));

        if (result.windows.length !== request.queries.length)
          throw new Error("Incomplete ticket refresh");
        const windows = new Map(
          request.queries.map((query, i) => [JSON.stringify(query), result.windows[i]])
        );

        if (ids.some((id) => !byId.has(id))) throw new Error("Missing ticket");
        setReading({ byId, windows, at: Date.now() });
        setLatestByUrl(latest);
        trackedTickets.current = trackedTickets.current.map((previous) => {
          const ticket = latest.get(previous.url);

          if (!ticket) return previous;
          if (previous.status !== ticket.status) onTrackedStatusChange?.(previous, ticket);

          return ticket;
        });
        delay = ERGON_TRACKING_POLL_MS;
        setFailedSince(undefined);
      } catch {
        if (abort.signal.aborted) return;
        setFailedSince((previous) => previous ?? Date.now());
        delay = Math.min(delay * 2, MAX_BACKOFF_MS);
      } finally {
        if (!abort.signal.aborted) {
          pending = undefined;
          timer = window.setTimeout(poll, delay);
        }
      }
    }
    function stop() {
      window.clearTimeout(timer);
      pending?.abort();
      pending = undefined;
    }
    function resume() {
      if (paused()) {
        stop();
        if (!navigator.onLine) setFailedSince((previous) => previous ?? Date.now());
      } else if (!pending) {
        window.clearTimeout(timer);
        void poll();
      }
    }
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    window.addEventListener("offline", resume);
    if (request.ids.length || request.queries.length) resume();
    else timer = window.setTimeout(poll, ERGON_TRACKING_POLL_MS);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", resume);
    };
  }, [requestKey, onTrackedStatusChange, trackingRevision]);

  return { trackedTickets, latestByUrl, updateTracking, clearTracking, reading, failedSince };
}
