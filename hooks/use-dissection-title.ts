"use client";

import type { UIMessage } from "ai";

import { useEffect, useMemo, useState } from "react";

import {
  heuristicTitle,
  replyPlainText,
  storedDissectionTitle,
  type DissectionTitle,
} from "@/lib/dissection/title";

/**
 * Titles fetched this session, by message id. The server writes the real title when a reply
 * finishes; the client asks for it on hover/focus of the dissect button, so it is usually here
 * before the click. Until it is, the instant heuristic shows.
 */
const titles = new Map<string, DissectionTitle>();
const inflight = new Map<string, Promise<DissectionTitle | null>>();

export function prefetchDissectionTitle(
  threadId: string | undefined,
  message: Pick<UIMessage, "id" | "parts">
): Promise<DissectionTitle | null> {
  const known = storedDissectionTitle(message) ?? titles.get(message.id);

  if (known) return Promise.resolve(known);
  if (!threadId) return Promise.resolve(null);
  const pending = inflight.get(message.id);

  if (pending) return pending;
  const request = fetch(`/api/chat/${threadId}/dissection`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ messageId: message.id }),
  })
    .then(async (res) => (res.ok ? ((await res.json()) as DissectionTitle) : null))
    .then((title) => {
      if (title?.title && title.source !== "heuristic") titles.set(message.id, title);

      return title;
    })
    .catch(() => null)
    .finally(() => inflight.delete(message.id));

  inflight.set(message.id, request);

  return request;
}

/** Synchronous first value (stored, cached, or heuristic), upgraded when the real title lands. */
export function useDissectionTitle(
  threadId: string | undefined,
  message: Pick<UIMessage, "id" | "parts">
): DissectionTitle {
  const immediate = useMemo(
    () =>
      storedDissectionTitle(message) ??
      titles.get(message.id) ??
      heuristicTitle(replyPlainText(message)),
    [message]
  );
  const [fetched, setFetched] = useState<DissectionTitle | null>(null);

  useEffect(() => {
    if (immediate.source !== "heuristic") return;
    let alive = true;

    void prefetchDissectionTitle(threadId, message).then((title) => {
      if (alive && title && title.source !== "heuristic") setFetched(title);
    });

    return () => {
      alive = false;
    };
  }, [threadId, message, immediate.source]);

  return fetched ?? immediate;
}
