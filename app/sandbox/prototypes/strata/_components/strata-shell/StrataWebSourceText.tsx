"use client";

import type { StrataTextSourceNode } from "@/lib/schemas/strata";
import type { PageTextState } from "./usePageTextExtraction";

import { useEffect, useRef } from "react";
import { FileDown } from "lucide-react";

import { Button } from "@/components/third-party/ui/button";
import { assertSafePublicHttpsUrl } from "@/lib/strata/safe-url";
import { webSourceGap } from "@/lib/strata/text-sources";

const SAVED = {
  link: "Only the link is saved, with no page text for drafts.",
  excerpt: "Only a short search excerpt is saved.",
  partial: "The page’s own text hasn’t been extracted.",
};

/** Says when a web source is missing its page's text, and offers to get it. */
export function StrataWebSourceText({
  source,
  state,
  localOnly,
  takeFocus,
  onFocusTaken,
  onExtract,
}: {
  source: StrataTextSourceNode;
  state?: PageTextState;
  localOnly: boolean;
  /** The source was just added, and the button that added it is gone. */
  takeFocus: boolean;
  onFocusTaken: () => void;
  onExtract: () => void;
}) {
  const notice = useRef<HTMLDivElement>(null);
  const gap = webSourceGap(source);
  const url = source.meta?.url && assertSafePublicHttpsUrl(source.meta.url);

  useEffect(() => {
    if (!takeFocus) return;
    notice.current?.focus();
    onFocusTaken();
  }, [takeFocus, onFocusTaken]);

  const busy = state?.name === "busy";
  // Clearing the extracted text brings the offer back.
  const done = state?.name === "done" && !gap;

  if (!url || !url.ok || (!gap && !done && !busy)) return null;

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
          {busy ? "Extracting text…" : done ? state.summary : gap && SAVED[gap]}
          {localOnly && !busy && !done && " Resume syncing to extract its text."}
        </p>
        {state?.name === "failed" && (
          <p role="alert" className="text-destructive">
            {state.error}
          </p>
        )}
      </div>
      {!busy && !done && !localOnly && (
        <Button
          variant="outline"
          className="min-h-11 rounded-full"
          onClick={() => {
            // This button is about to go.
            notice.current?.focus();
            onExtract();
          }}
        >
          <FileDown aria-hidden />
          {state?.name === "failed" ? "Try again" : "Extract text"}
        </Button>
      )}
    </div>
  );
}
