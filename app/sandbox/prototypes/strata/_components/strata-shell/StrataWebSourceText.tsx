"use client";

import type { StrataTextSourceNode } from "@/lib/schemas/strata";

import { useEffect, useRef, useState } from "react";
import { FileDown } from "lucide-react";

import { Button } from "@/components/third-party/ui/button";
import { extractPage } from "@/lib/strata/client-imports";
import { assertSafePublicHttpsUrl } from "@/lib/strata/safe-url";
import { countStrataWords, webSourceGap } from "@/lib/strata/text-sources";

type State =
  | { name: "idle" | "busy" }
  | { name: "failed"; error: string }
  | { name: "done"; summary: string };

/**
 * Says when a web source holds only its link or a search excerpt, and gets the page's text the way
 * a Link import does. The source is already saved, so failing or leaving loses nothing.
 */
export function StrataWebSourceText({
  source,
  pageId,
  localOnly,
  startNow,
  onStarted,
  onText,
}: {
  source: StrataTextSourceNode;
  pageId: string;
  localOnly: boolean;
  /** The source was just added from a search. Opening an older one never fetches by itself. */
  startNow: boolean;
  onStarted: () => void;
  /** False when the page has no room for the text. */
  onText: (text: string) => boolean;
}) {
  const [state, setState] = useState<State>({ name: "idle" });
  const request = useRef<AbortController | null>(null);
  const notice = useRef<HTMLDivElement>(null);
  const gap = webSourceGap(source);
  const url = source.meta?.url && assertSafePublicHttpsUrl(source.meta.url);

  async function extract() {
    if (request.current || !url || !url.ok) return;
    const controller = new AbortController();

    request.current = controller;
    setState({ name: "busy" });
    // The control that started this is gone or about to be.
    notice.current?.focus();
    try {
      const { node, truncated } = await extractPage(pageId, url.href, controller.signal);

      if (controller.signal.aborted) return;
      if (!onText(node.body))
        throw new Error("Couldn’t add the text to this page. The source is unchanged.");
      setState({
        name: "done",
        summary: truncated
          ? `Text extracted, first ${node.body.length.toLocaleString()} characters only`
          : `Text extracted · ${countStrataWords(node.body).toLocaleString()} words`,
      });
    } catch (error) {
      if (!controller.signal.aborted)
        setState({
          name: "failed",
          error: error instanceof Error ? error.message : "Couldn’t extract text. Try again.",
        });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  useEffect(() => {
    if (startNow && !localOnly) {
      onStarted();
      void extract();
    }

    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, []);

  // Undoing or clearing the extracted text brings the offer back.
  const done = state.name === "done" && !gap;
  const failed = state.name === "failed";
  const busy = state.name === "busy";

  if (!url || !url.ok || (!gap && !done && !failed && !busy)) return null;
  const saved =
    gap === "excerpt"
      ? "Only a short search excerpt is saved."
      : gap === "link"
        ? "Only the link is saved, with no page text for drafts."
        : "";

  return (
    <div
      ref={notice}
      tabIndex={-1}
      role="group"
      aria-label="Page text"
      className="flex shrink-0 flex-wrap items-center gap-inline-sm rounded-xl px-inset-md text-sm focus-visible:bg-foreground/5 focus-visible:outline-hidden"
    >
      <div className="min-w-0 flex-1 basis-60 break-words">
        <p role="status" className="text-muted-foreground">
          {busy ? "Extracting text…" : done ? state.summary : saved}
          {localOnly && !busy && !done && " Resume syncing to extract its text."}
        </p>
        {failed && (
          <p role="alert" className="text-destructive">
            {state.error}
          </p>
        )}
      </div>
      {!busy && !done && !localOnly && (
        <Button variant="outline" className="min-h-11 rounded-full" onClick={() => void extract()}>
          <FileDown aria-hidden />
          {failed ? "Try again" : "Extract text"}
        </Button>
      )}
    </div>
  );
}
