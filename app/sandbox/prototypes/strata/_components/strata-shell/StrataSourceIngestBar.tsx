"use client";

import type { StrataTextSourceNode } from "@/lib/schemas/strata";
import type { SearchHit } from "@/lib/strata/client-imports";

import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ClipboardPaste, ExternalLink, FileUp, Plus, Search } from "lucide-react";

import { Button } from "@/components/third-party/ui/button";
import { Input } from "@/components/third-party/ui/input";
import { Textarea } from "@/components/third-party/ui/textarea";
import {
  STRATA_CLIPBOARD_PASTE_MAX_CHARS,
  STRATA_TEXT_SOURCE_BODY_MAX,
} from "@/lib/schemas/strata";
import { importUrl, searchSources } from "@/lib/strata/client-imports";
import { newSource } from "@/lib/strata/editor-sources";
import { assertSafePublicHttpsUrl } from "@/lib/strata/safe-url";
import { sanitizeRawUserInput } from "@/lib/strata/input-safety";

export type StrataIngestMode = "web" | "url" | "files" | "paste";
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
  onAppendNodes,
  onPaste,
}: {
  pageId: string;
  mode: StrataIngestMode;
  remaining: number;
  onAppendNodes: (nodes: StrataTextSourceNode[]) => void;
  onPaste: (text: string) => void;
}) {
  const [value, setValue] = useState("");
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [preview, setPreview] = useState<StrataTextSourceNode | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const pastedText = useRef<HTMLTextAreaElement>(null);
  const query = value.trim();
  const isUrl = mode === "url";
  const pasteTooLong = value.length > STRATA_CLIPBOARD_PASTE_MAX_CHARS;
  const [pasteNotice, setPasteNotice] = useState("");

  useEffect(() => () => request.current?.abort(), []);
  function reset(value: string) {
    request.current?.abort();
    request.current = null;
    setBusy(false);
    setPreview(null);
    setHits(null);
    setError("");
    setValue(value);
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
  // Opening Paste is the request to paste, so the keyboard shortcut works at once. Reading the
  // clipboard here instead would raise a browser prompt just for opening the panel.
  useEffect(() => {
    if (mode === "paste") pastedText.current?.focus();
  }, [mode]);
  // Safari and Firefox confirm this read with their own Paste button, which a page can't skip.
  // Focus stays put until they answer, because moving it can dismiss that button.
  async function pasteFromClipboard(signal: AbortSignal) {
    let text = "";
    let notice = "";

    setPasteNotice("");
    try {
      text = (await navigator.clipboard.readText()).replace(/\r\n?/g, "\n");
      if (!text.trim()) notice = "There’s no text on the clipboard.";
    } catch {
      // A dismissed confirmation and a blocked permission look the same from here.
      notice = "Nothing was pasted. Use your keyboard shortcut or the field’s own Paste menu.";
    }
    const field = pastedText.current;

    if (signal.aborted || !field) return;
    if (notice) setPasteNotice(notice);
    else {
      const { selectionStart: start, selectionEnd: end, value: current } = field;

      flushSync(() => setValue(current.slice(0, start) + text + current.slice(end)));
      field.setSelectionRange(start + text.length, start + text.length);
    }
    field.focus();
  }
  async function search(signal: AbortSignal) {
    if (isUrl) {
      const safe = assertSafePublicHttpsUrl(query);

      if (!safe.ok) throw new Error(safe.reason);
      // The endpoint returns an unsaved node. Approval reuses the preview.
      const node = await importUrl(pageId, safe.href, signal);

      if (!signal.aborted) setPreview(node);
    } else {
      const results = await searchSources(pageId, query, signal);

      if (!signal.aborted) setHits(results.filter((hit) => assertSafePublicHttpsUrl(hit.url).ok));
    }
  }

  return (
    <div className="min-h-0 flex-1 space-y-stack-lg overflow-y-auto overscroll-y-contain p-inset-md">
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
            {typeof navigator.clipboard?.readText === "function" && (
              <Button
                variant="ghost"
                className="min-h-11 rounded-full"
                onClick={() => void perform(pasteFromClipboard)}
              >
                <ClipboardPaste aria-hidden />
                Paste from clipboard
              </Button>
            )}
          </div>
          <p id="strata-paste-help" role="status" className="text-sm text-muted-foreground">
            {pasteNotice ||
              "Paste straight into the field. If you use the button, your browser may ask you to confirm."}
          </p>
          <Textarea
            ref={pastedText}
            aria-label="Pasted text"
            aria-describedby="strata-paste-help"
            placeholder="Paste a passage here…"
            value={value}
            onChange={(event) => {
              setPasteNotice("");
              reset(event.target.value);
            }}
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
            <label className="text-lg font-medium" htmlFor="strata-import">
              {isUrl ? "Import a web page" : "Search the web"}
            </label>
            <div className="flex flex-wrap items-center gap-inline-sm">
              <Input
                id="strata-import"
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
          {preview && (
            <div className="space-y-stack-md">
              <Input
                aria-label="Source title"
                maxLength={512}
                value={preview.title}
                onChange={(event) => setPreview({ ...preview, title: event.target.value })}
                className="min-h-11"
              />
              <Button className="min-h-11 rounded-full" onClick={() => onAppendNodes([preview])}>
                <Plus aria-hidden />
                Add to sources
              </Button>
              <p className="whitespace-pre-wrap break-words text-sm leading-relaxed text-muted-foreground">
                {preview.body}
              </p>
            </div>
          )}
          {hits && (
            <div className="space-y-stack-lg">
              {!hits.length && (
                <p className="text-sm text-muted-foreground" role="status">
                  No results. Try a different search.
                </p>
              )}
              {hits.map((hit, index) => (
                <div key={index} className="space-y-stack-xs border-t border-border/50 pt-inset-sm">
                  <a
                    className="organic-focus inline-flex min-h-11 items-center gap-inline-sm break-words rounded-lg font-medium"
                    href={hit.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {hit.title || hit.url}
                    <ExternalLink className="size-4 shrink-0" aria-hidden />
                  </a>
                  <p className="line-clamp-4 break-words text-sm leading-relaxed text-muted-foreground">
                    {hit.snippet}
                  </p>
                  <Button
                    variant="outline"
                    className="min-h-11 rounded-full"
                    onClick={() => {
                      const body = sanitizeRawUserInput(
                        [hit.snippet, `Source URL: ${hit.url}`].filter(Boolean).join("\n\n")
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
                    {hit.snippet ? "Add excerpt" : "Add reference"}
                  </Button>
                </div>
              ))}
            </div>
          )}
        </>
      )}
      {error && (
        <p className="break-words text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
