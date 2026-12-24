"use client";

import type { StrataTextSourceNode } from "@/lib/schemas/strata";

import { useMemo, useRef, useState } from "react";
import { ChevronDown, ExternalLink, Plus } from "lucide-react";

import { StrataWebGlance, useEscapeToClose } from "./StrataWebGlance";

import { Button } from "@/components/third-party/ui/button";
import { Textarea } from "@/components/third-party/ui/textarea";
import { STRATA_TEXT_SOURCE_BODY_MAX } from "@/lib/schemas/strata";
import { linkExcerpt } from "@/lib/strata/link-excerpt";
import { countStrataWords } from "@/lib/strata/text-sources";
import { cn } from "@/lib/utils";

type Panel = "text" | "page";

/**
 * One page on its way to becoming a source: what was extracted, in the page's own words, before
 * anything is saved. The excerpt is a slice of the text (no model); Add saves the whole text.
 */
export function StrataLinkPreview({
  url,
  node,
  truncated,
  error,
  onTitleChange,
  onAdd,
}: {
  url: string;
  /** The extracted, unsaved source. Null while extracting and after a failure. */
  node: StrataTextSourceNode | null;
  truncated: boolean;
  error: string;
  onTitleChange: (title: string) => void;
  onAdd: () => void;
}) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const card = useRef<HTMLDivElement>(null);
  const toggles = useRef<Record<Panel, HTMLButtonElement | null>>({ text: null, page: null });
  const body = node?.body ?? "";
  const excerpt = useMemo(() => linkExcerpt(body), [body]);
  const words = useMemo(() => countStrataWords(body), [body]);
  const host = new URL(url).hostname.replace(/^www\./, "");
  const state = node ? "ready" : error ? "failed" : "loading";

  function close() {
    if (panel) toggles.current[panel]?.focus();
    setPanel(null);
  }
  useEscapeToClose(card, panel !== null, close);

  const toggle = (key: Panel, label: string) => (
    <Button
      ref={(element) => {
        toggles.current[key] = element;
      }}
      variant="ghost"
      className="min-h-11 rounded-full"
      aria-expanded={panel === key}
      aria-controls={panel === key ? `strata-link-${key}` : undefined}
      onClick={() => setPanel(panel === key ? null : key)}
    >
      {label}
      <ChevronDown className={cn(panel === key && "rotate-180")} aria-hidden />
    </Button>
  );

  return (
    <div
      ref={card}
      role="region"
      aria-label={`Link preview from ${host}`}
      className="flex flex-col gap-stack-md rounded-2xl border border-border bg-background p-inset-md @lg/editor:p-inset-lg"
    >
      <div className="flex flex-col gap-stack-xs">
        <p className="truncate text-sm text-muted-foreground">{host}</p>
        {node && (
          // A field that wraps, so a long page title stays readable on a phone. One line of text.
          <Textarea
            aria-label="Source title"
            placeholder="Untitled source"
            rows={1}
            maxLength={512}
            value={node.title}
            onChange={(event) => onTitleChange(event.target.value.replace(/\s*\n\s*/g, " "))}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) event.preventDefault();
            }}
            className="organic-focus field-sizing-content min-h-11 resize-none rounded-lg border-0 px-0 text-xl shadow-none dark:bg-transparent font-medium tracking-tight md:text-xl"
          />
        )}
        <p role="status" className="flex items-center gap-inline-sm text-sm">
          <span
            aria-hidden
            className={cn(
              "size-2 shrink-0 rounded-full",
              state === "ready"
                ? "bg-emerald-500"
                : state === "failed"
                  ? "bg-destructive"
                  : "bg-muted-foreground"
            )}
          />
          {state === "loading"
            ? "Extracting text…"
            : state === "failed"
              ? "No text extracted"
              : truncated
                ? `Text extracted, first ${STRATA_TEXT_SOURCE_BODY_MAX.toLocaleString()} characters only`
                : `Text extracted · ${words.toLocaleString()} ${words === 1 ? "word" : "words"}`}
        </p>
      </div>
      {node && (
        <div className="flex flex-col gap-stack-xs border-t border-border/50 pt-inset-md">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
            Excerpt
          </h3>
          <blockquote className="max-w-prose break-words leading-relaxed">{excerpt}</blockquote>
        </div>
      )}
      {state === "failed" && (
        <p role="alert" className="break-words text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-inline-sm border-t border-border/50 pt-inset-md">
        {node && toggle("text", "Read full text")}
        {toggle("page", "View page")}
        {panel !== "page" && (
          // The open page view carries this same link in its header.
          <Button
            asChild
            variant="ghost"
            className="min-h-11 rounded-full font-normal text-muted-foreground"
          >
            <a href={url} target="_blank" rel="noopener noreferrer">
              Open original
              <ExternalLink aria-hidden />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          </Button>
        )}
        {node && (
          <Button className="ml-auto min-h-11 rounded-full" onClick={onAdd}>
            <Plus aria-hidden />
            Add to sources
          </Button>
        )}
      </div>
      {node && panel === "text" && (
        <div id="strata-link-text" role="region" aria-label="Full text">
          <p className="max-w-prose whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">
            {body}
          </p>
        </div>
      )}
      {panel === "page" && (
        <StrataWebGlance
          id="strata-link-page"
          url={url}
          title={node?.title || host}
          onClose={close}
        />
      )}
    </div>
  );
}
