import { z } from "zod";

import {
  type StrataIngestRequest,
  type StrataLinkBlockProcessRequest,
  StrataTextSourceNodeSchema,
} from "@/lib/schemas/strata";
import { StrataLinkBlockStreamChunkSchema } from "@/lib/strata/link-block-status";

const Results = z.array(z.object({ title: z.string(), url: z.string(), snippet: z.string() }));

export type SearchHit = z.infer<typeof Results>[number];

async function request(
  route: "ingest" | "link-block",
  body: StrataIngestRequest | StrataLinkBlockProcessRequest,
  signal: AbortSignal
) {
  const res = await fetch(`/api/prototypes/strata/${route}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  }).catch(() => null);

  if (!res) throw new Error("Check your connection and try again.");
  if (res.status === 401) throw new Error("Sign in again to import sources.");
  if (!res.ok) {
    const data = await res.json().catch(() => null);

    if (data?.code === "plan_limit")
      throw new Error("Plan limit reached. You can still paste text into your notes.");
    if (data?.code === "plan_unavailable")
      throw new Error("Couldn’t check your plan. Try again shortly.");
    if (res.status === 429) throw new Error("Too many imports. Wait a moment and try again.");

    throw new Error(
      typeof data?.error === "string" && res.status < 500
        ? data.error
        : "Couldn’t import this source. Try again or paste the text."
    );
  }

  return res;
}

/** Extracts a page into an unsaved source. `truncated` means the page was longer than a source holds. */
export async function extractPage(pageId: string, url: string, signal: AbortSignal) {
  const res = await request("ingest", { op: "url_commit", pageId, url }, signal);
  const data = await res.json().catch(() => null);
  const node = StrataTextSourceNodeSchema.safeParse(data?.node);

  if (!node.success || !node.data.body.trim())
    throw new Error("No readable text found. Try pasting the text instead.");

  return { node: node.data, truncated: data?.truncated === true };
}

export async function importUrl(pageId: string, url: string, signal: AbortSignal) {
  return (await extractPage(pageId, url, signal)).node;
}

export async function searchSources(pageId: string, query: string, signal: AbortSignal) {
  const res = await request("ingest", { op: "search", pageId, query }, signal);
  const data = await res.json().catch(() => null);
  const hits = Results.safeParse(data?.results);

  if (!hits.success) throw new Error("Search is unavailable. Try again.");

  return hits.data;
}

/**
 * Whether the page's own headers let it be framed. Stage's check is reused as is: it reads the
 * headers on the server and never relays the page. Throws when there is no answer.
 */
export async function checkWebGlance(url: string, signal: AbortSignal) {
  const res = await fetch(`/api/stage/web-check?url=${encodeURIComponent(url)}`, { signal });

  if (!res.ok) throw new Error("Couldn’t check this page.");

  return z.object({ embeddable: z.boolean() }).parse(await res.json()).embeddable;
}

export async function summarizeSourceLink(
  input: StrataLinkBlockProcessRequest,
  signal: AbortSignal,
  onStatus: (status: string) => void
) {
  const res = await request("link-block", input, signal);
  const reader = res.body?.getReader();

  if (!reader) throw new Error("Couldn’t read the link summary.");
  const decoder = new TextDecoder();
  let buffer = "";

  try {
    while (!signal.aborted) {
      const { done, value } = await reader.read();

      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split("\n");

      buffer = done ? "" : (lines.pop() ?? "");
      for (const line of lines) {
        if (!line.trim()) continue;
        let json: unknown;

        try {
          json = JSON.parse(line);
        } catch {
          continue;
        }
        const { data } = StrataLinkBlockStreamChunkSchema.safeParse(json);

        if (data?.type === "error") throw new Error(data.error);
        if (data?.type === "status" && data.event.blockId === input.blockId)
          onStatus(data.event.message);
        if (
          data?.type === "result" &&
          data.result.blockId === input.blockId &&
          data.result.summary.trim()
        )
          return data.result;
      }
      if (done) break;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  throw new Error("The summary was incomplete. Try again.");
}
