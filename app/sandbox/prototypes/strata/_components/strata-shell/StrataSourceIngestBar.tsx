"use client";

import type { StrataTextSourceNode } from "@/lib/schemas/strata";
import type { SearchHit } from "@/lib/strata/client-imports";
import type { RefObject } from "react";
import type { StrataImportDraft, StrataIngestMode } from "./strata-shell-model";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ClipboardPaste, FileUp, Plus, Search } from "lucide-react";

import { StrataLinkPreview } from "./StrataLinkPreview";
import { StrataWebGlance, useEscapeToClose } from "./StrataWebGlance";

import { Button } from "@/components/third-party/ui/button";
import { Input } from "@/components/third-party/ui/input";
import { Textarea } from "@/components/third-party/ui/textarea";
import {
  STRATA_CLIPBOARD_PASTE_MAX_CHARS,
  STRATA_TEXT_SOURCE_BODY_MAX,
} from "@/lib/schemas/strata";
import { extractPage, searchSources } from "@/lib/strata/client-imports";
import { newSource } from "@/lib/strata/editor-sources";
import { assertSafePublicHttpsUrl } from "@/lib/strata/safe-url";
import { sanitizeRawUserInput } from "@/lib/strata/input-safety";
import { sourceUrlLine } from "@/lib/strata/text-sources";
import { cn } from "@/lib/utils";

const EXTENSIONS = ".txt,.md,.csv,.json,.ts,.tsx,.js,.jsx,.html,.css,.xml,.yaml,.yml";

async function readFiles(files: File[], remaining: number) {
  if (files.length > remaining) throw new Error(`You have space for ${remaining} more sources.`);
  const nodes: StrataTextSourceNode[] = [];
  let total = 0;

  for (const file of files) {
    if (!EXTENSIONS.split(",").some((ext) => file.name.toLowerCase().endsWith(ext)))
      throw new Error("Choose a plain text, Markdown, data or code file.");
    if (file.size > STRATA_TEXT_SOURCE_BODY_MAX * 4)
      throw new Error("This file is too large for a page.");
    const text = await file.text();

    total += text.length;
    if (total > STRATA_TEXT_SOURCE_BODY_MAX)
      throw new Error("Choose fewer or shorter files. A page holds up to 120,000 characters.");
    if (!text.trim() || text.includes("\0"))
      throw new Error(`Couldn’t read text from ${file.name}.`);
    const body = sanitizeRawUserInput(text);

    if (!body.trim()) throw new Error(`No readable content in ${file.name}.`);
    const filename = file.name.slice(0, 512);

    nodes.push({ ...newSource("file", filename, body), meta: { filename } });
  }

  return nodes;
}

export function StrataSourceIngestPanels({
  pageId,
  mode,
  remaining,
  importDraft,
  onAppendNodes,
  onPaste,
}: {
  pageId: string;
  mode: StrataIngestMode;
  remaining: number;
  /** Read on mount and written as you type, so switching views keeps an unfinished import. */
  importDraft: RefObject<StrataImportDraft | null>;
  onAppendNodes: (nodes: StrataTextSourceNode[]) => void;
  onPaste: (text: string) => void;
}) {
  const inputId = useId();
  const [value, setValueState] = useState(() =>
    importDraft.current?.mode === mode ? importDraft.current.value : ""
  );
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [preview, setPreview] = useState<StrataTextSourceNode | null>(null);
  const [link, setLink] = useState<{ href: string; truncated: boolean } | null>(null);
  const [glance, setGlance] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const pastedText = useRef<HTMLTextAreaElement>(null);
  const glanceTitle = useRef<HTMLButtonElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const query = value.trim();
  const isUrl = mode === "url";
  const pasteTooLong = value.length > STRATA_CLIPBOARD_PASTE_MAX_CHARS;

  useEffect(() => () => request.current?.abort(), []);
  useEscapeToClose(results, glance !== null, closeGlance);
  function setValue(next: string) {
    importDraft.current = next.trim() ? { mode, value: next } : null;
    setValueState(next);
  }
  function reset(value: string) {
    request.current?.abort();
    request.current = null;
    setBusy(false);
    setPreview(null);
    setHits(null);
    setLink(null);
    setGlance(null);
    setError("");
    setValue(value);
  }
  function closeGlance() {
    glanceTitle.current?.focus();
    setGlance(null);
  }
  async function perform(task: (signal: AbortSignal) => Promise<void>) {
    if (request.current) return;
    const controller = new AbortController();

    request.current = controller;
    setBusy(true);
    setError("");
    try {
      await task(controller.signal);
    } catch (err) {
      if (!controller.signal.aborted)
        setError(err instanceof Error ? err.message : "Couldn’t import this source. Try again.");
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false);
        request.current = null;
      }
    }
  }
  async function search(signal: AbortSignal) {
    if (isUrl) {
      const safe = assertSafePublicHttpsUrl(query);

      if (!safe.ok) throw new Error(safe.reason);
      // The endpoint returns an unsaved node. Approval reuses the preview.
      setLink({ href: safe.href, truncated: false });
      const { node, truncated } = await extractPage(pageId, safe.href, signal);

      if (signal.aborted) return;
      setLink({ href: safe.href, truncated });
      setPreview(node);
    } else {
      const results = await searchSources(pageId, query, signal);

      if (!signal.aborted) setHits(results.filter((hit) => assertSafePublicHttpsUrl(hit.url).ok));
    }
  }

  return (
    // Scrolling clips at this box's edge. Reach into the card's padding (at least `inset-sm`) so the
    // glow around a result title is not cut off.
    <div className="-mx-inset-sm min-h-0 flex-1 space-y-stack-lg overflow-y-auto overscroll-y-contain px-inset-xl py-inset-md">
      {mode === "files" ? (
        <div className="flex flex-col items-start gap-stack-md">
          <h2 className="text-lg font-medium">Import text files</h2>
          <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">
            Choose one or more plain text, Markdown, data or code files. Each file becomes a
            separate source.
          </p>
          <input
            hidden
            ref={fileInput}
            type="file"
            multiple
            accept={EXTENSIONS}
            aria-label="Choose files"
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);

              event.currentTarget.value = "";
              if (files.length)
                void perform(async (signal) => {
                  const nodes = await readFiles(files, remaining);

                  if (!signal.aborted) onAppendNodes(nodes);
                });
            }}
          />
          <Button
            className="min-h-11 rounded-full"
            onClick={() => fileInput.current?.click()}
            disabled={busy}
          >
            <FileUp aria-hidden />
            {busy ? "Reading files…" : "Choose files"}
          </Button>
        </div>
      ) : mode === "paste" ? (
        <div className="flex flex-col gap-stack-md">
          <div className="flex flex-wrap items-center justify-between gap-inline-sm">
            <h2 className="text-lg font-medium">Paste text</h2>
            <Button
              variant="ghost"
              className="min-h-11 rounded-full"
              disabled={busy}
              onClick={() =>
                void perform(async (signal) => {
                  try {
                    const text = await navigator.clipboard.readText();

                    if (!signal.aborted) setValue(text);
                  } catch {
                    if (!signal.aborted) pastedText.current?.focus();
                    throw new Error(
                      "Clipboard access is unavailable. Paste directly in the field."
                    );
                  }
                })
              }
            >
              <ClipboardPaste aria-hidden />
              Read clipboard
            </Button>
          </div>
          <Textarea
            ref={pastedText}
            aria-label="Pasted text"
            placeholder="Paste a passage here…"
            value={value}
            onChange={(event) => reset(event.target.value)}
            className="min-h-32 resize-y rounded-xl p-inset-md text-base leading-relaxed"
          />
          {pasteTooLong && (
            <p role="alert" className="text-sm text-destructive">
              Shorten this passage to 24,000 characters or import a file.
            </p>
          )}
          <div className="flex flex-wrap gap-inline-sm">
            <Button
              className="min-h-11 rounded-full"
              disabled={busy || !query || pasteTooLong}
              onClick={() =>
                onAppendNodes([
                  newSource("clipboard", query.split("\n", 1)[0]!.slice(0, 80), value),
                ])
              }
            >
              Add as source
            </Button>
            <Button
              variant="outline"
              className="min-h-11 rounded-full"
              disabled={busy || !query || pasteTooLong}
              onClick={() => onPaste(value)}
            >
              Append to note
            </Button>
          </div>
        </div>
      ) : (
        <>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (query && !preview && !hits) void perform(search);
            }}
            className="flex flex-col gap-stack-sm"
          >
            <label className="text-lg font-medium" htmlFor={inputId}>
              {isUrl ? "Import a web page" : "Search the web"}
            </label>
            <div className="flex flex-wrap items-center gap-inline-sm">
              <Input
                id={inputId}
                type={isUrl ? "url" : "search"}
                required
                maxLength={isUrl ? 2048 : 500}
                value={value}
                onChange={(event) => reset(event.target.value)}
                placeholder={isUrl ? "https://…" : "Search for a topic…"}
                className="min-h-11 min-w-0 flex-1 rounded-xl"
              />
              <Button
                type="submit"
                disabled={!query || busy || Boolean(preview || hits)}
                className="min-h-11 rounded-full"
              >
                <Search aria-hidden />
                {busy ? "Looking…" : isUrl ? "Preview" : "Search"}
              </Button>
            </div>
          </form>
          {link && (
            <StrataLinkPreview
              key={link.href}
              url={link.href}
              node={preview}
              truncated={link.truncated}
              error={error}
              onTitleChange={(title) => preview && setPreview({ ...preview, title })}
              onAdd={() => preview && onAppendNodes([preview])}
            />
          )}
          {hits && (
            <div ref={results} className="space-y-stack-lg">
              {!hits.length && (
                <p className="text-sm text-muted-foreground" role="status">
                  No results. Try a different search.
                </p>
              )}
              {hits.map((hit, index) => (
                <div key={index} className="space-y-stack-xs border-t border-border/50 pt-inset-sm">
                  <button
                    type="button"
                    ref={glance === index ? glanceTitle : undefined}
                    // Focus glows. `organic-focus` would draw a hard line under the title.
                    className="organic-lumen-field focus-visible:bg-foreground/10 focus-visible:outline-hidden -mx-inset-sm inline-flex min-h-11 max-w-full items-center gap-inline-sm rounded-lg px-inset-sm py-inset-sm text-left font-medium"
                    aria-expanded={glance === index}
                    aria-controls={glance === index ? `strata-glance-${index}` : undefined}
                    onClick={() => setGlance(glance === index ? null : index)}
                  >
                    <span className="min-w-0 break-words">{hit.title || hit.url}</span>
                    <ChevronDown
                      className={cn("size-4 shrink-0", glance === index && "rotate-180")}
                      aria-hidden
                    />
                  </button>
                  <p className="line-clamp-4 break-words text-sm leading-relaxed text-muted-foreground">
                    {hit.snippet}
                  </p>
                  <Button
                    variant="outline"
                    className="min-h-11 rounded-full"
                    onClick={() => {
                      // Saved as it is; the page's text is then extracted into it.
                      const body = sanitizeRawUserInput(
                        [hit.snippet, sourceUrlLine(hit.url)].filter(Boolean).join("\n\n")
                      );

                      onAppendNodes([
                        {
                          ...newSource("web_query", (hit.title || hit.url).slice(0, 512), body),
                          meta: { url: hit.url, query },
                        },
                      ]);
                    }}
                  >
                    <Plus aria-hidden />
                    Add to sources
                  </Button>
                  {glance === index && (
                    <StrataWebGlance
                      id={`strata-glance-${index}`}
                      url={hit.url}
                      title={hit.title || hit.url}
                      onClose={closeGlance}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {error && !link && (
        <p className="break-words text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
