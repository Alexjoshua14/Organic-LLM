"use client";

import type { StrataNotepadBlock } from "@/lib/strata/notepad-blocks";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link2, Loader2, Plus, Trash2 } from "lucide-react";

import { Button } from "@/components/third-party/ui/button";
import { Input } from "@/components/third-party/ui/input";
import { createLinkBlock, createTextBlock } from "@/lib/strata/notepad-blocks";
import { assertSafePublicHttpsUrl } from "@/lib/strata/safe-url";
import { cn } from "@/lib/utils";

type LinkProcessResult = { title: string; summary: string };
type LinkRequest = { blockId: string; url: string; signal: AbortSignal };

export type BlockNotepadSurfaceProps = {
  blocks: StrataNotepadBlock[];
  reduceMotion?: boolean | null;
  onBlocksChange: (next: StrataNotepadBlock[]) => void;
  onProcessLink?: (
    args: LinkRequest & { onStatus: (message: string) => void }
  ) => Promise<LinkProcessResult>;
  onEscalateLink?: (args: LinkRequest) => Promise<void>;
};

type Work = { blockId: string; message: string; failed?: boolean };

export function BlockNotepadSurface({
  blocks,
  reduceMotion,
  onBlocksChange,
  onProcessLink,
  onEscalateLink,
}: BlockNotepadSurfaceProps) {
  const [work, setWork] = useState<Work | null>(null);
  const running = useRef<AbortController | null>(null);
  const latest = useRef(blocks);
  const fields = useRef(new Map<string, HTMLTextAreaElement | HTMLInputElement>());
  const focusNext = useRef<string | null>(null);

  useLayoutEffect(() => {
    latest.current = blocks;
    if (focusNext.current) {
      fields.current.get(focusNext.current)?.focus();
      focusNext.current = null;
    }
  }, [blocks]);
  useEffect(() => () => running.current?.abort(), []);

  const append = (block: StrataNotepadBlock) => {
    focusNext.current = block.id;
    onBlocksChange([...blocks, block]);
  };
  const remove = (id: string) => {
    const remaining = blocks.filter((block) => block.id !== id);

    if (work?.blockId === id) setWork(null);
    onBlocksChange(remaining.length ? remaining : [createTextBlock()]);
  };

  // Streaming progress is transient. Only commit the finished summary, against
  // the latest blocks so typing in the rest of the note is never rolled back.
  const loadLink = async (block: Extract<StrataNotepadBlock, { type: "link" }>, full = false) => {
    if (running.current || !onProcessLink) return;
    const blockId = block.id;
    const safe = assertSafePublicHttpsUrl(block.url);

    if (!safe.ok) {
      setWork({ blockId, failed: true, message: safe.reason });

      return;
    }
    const controller = new AbortController();

    running.current = controller;
    const { signal } = controller;
    const request = { blockId, url: safe.href, signal };
    const onStatus = (message: string) => {
      if (!signal.aborted) setWork({ blockId, message });
    };

    onStatus(full ? "Importing page…" : "Reading link…");
    try {
      if (full && onEscalateLink) await onEscalateLink(request);
      else {
        const result = await onProcessLink({ ...request, onStatus });

        if (signal.aborted) return;
        onBlocksChange(
          latest.current.map((candidate) =>
            candidate.id === blockId && candidate.type === "link" && candidate.url === block.url
              ? {
                  id: blockId,
                  type: "link",
                  url: safe.href,
                  state: "resolved",
                  title: result.title,
                  summary: result.summary,
                }
              : candidate
          )
        );
      }
      if (!signal.aborted) setWork(null);
    } catch (error) {
      if (!signal.aborted)
        setWork({
          blockId,
          failed: true,
          message: error instanceof Error ? error.message : "Couldn’t read this link. Try again.",
        });
    } finally {
      running.current = null;
    }
  };
  const busy = Boolean(work && !work.failed);

  return (
    // Scrolling clips at this box's edge. Reach into the card's padding (at least `inset-sm`) so the
    // Lumen on the controls along the edge is not cut off.
    <div className="-mx-inset-sm -mb-inset-sm flex min-h-0 flex-1 flex-col gap-stack-md overflow-y-auto overscroll-y-contain px-inset-sm pb-inset-sm">
      {blocks.map((block, index) => {
        const fieldRef = (node: HTMLTextAreaElement | HTMLInputElement | null) => {
          if (node) fields.current.set(block.id, node);
          else fields.current.delete(block.id);
        };

        if (block.type === "text") {
          return (
            <textarea
              key={block.id}
              ref={fieldRef}
              value={block.text}
              rows={3}
              aria-label={index === 0 ? "Note text" : `Text block ${index + 1}`}
              placeholder={
                index === 0
                  ? "Write a thought, paste your notes, or bring in a source…"
                  : "Continue writing…"
              }
              onChange={(event) => {
                const text = event.currentTarget.value;

                onBlocksChange(
                  blocks.map((current) => (current.id === block.id ? { ...block, text } : current))
                );
              }}
              onKeyDown={(event) => {
                if (
                  event.nativeEvent.isComposing ||
                  event.key !== "Backspace" ||
                  block.text ||
                  index === 0
                )
                  return;
                event.preventDefault();
                focusNext.current = blocks[index - 1]!.id;
                remove(block.id);
              }}
              className={cn(
                "organic-focus field-sizing-content min-h-24 w-full shrink-0 resize-none rounded-xl bg-transparent p-inset-md text-base leading-7 text-foreground placeholder:text-muted-foreground focus-visible:bg-foreground/5",
                blocks.length === 1 && "grow"
              )}
            />
          );
        }
        const currentWork = work?.blockId === block.id ? work : null;
        const processing = Boolean(currentWork && !currentWork.failed);
        const resolved = block.state === "resolved" && Boolean(block.summary);

        return (
          <div
            key={block.id}
            className="shrink-0 space-y-stack-sm rounded-xl bg-muted/30 p-inset-md"
          >
            <div className="flex items-center gap-inline-sm">
              <Input
                ref={fieldRef}
                type="url"
                aria-label="Link address"
                maxLength={2048}
                value={block.url}
                disabled={processing}
                className="min-h-11 min-w-0 flex-1"
                placeholder="https://example.com"
                onChange={(event) => {
                  const url = event.currentTarget.value;

                  if (currentWork) setWork(null);
                  onBlocksChange(
                    blocks.map((current) =>
                      current.id === block.id
                        ? { type: "link", state: "idle", id: block.id, url }
                        : current
                    )
                  );
                }}
              />
              <Button
                variant="ghost"
                className="size-11 rounded-full"
                disabled={processing}
                type="button"
                aria-label="Remove link"
                onClick={() => remove(block.id)}
              >
                <Trash2 aria-hidden />
              </Button>
            </div>
            {resolved && (
              <div className="space-y-stack-xs break-words text-sm leading-relaxed">
                <p className="font-medium">{block.title || block.url}</p>
                <p className="text-muted-foreground">{block.summary}</p>
              </div>
            )}
            {onProcessLink && (
              <div className="flex flex-wrap items-center gap-inline-sm">
                <Button
                  type="button"
                  disabled={busy || !block.url.trim()}
                  variant="outline"
                  className="min-h-11 rounded-full"
                  onClick={() => void loadLink(block)}
                >
                  {processing ? (
                    <Loader2 aria-hidden className={reduceMotion ? "" : "animate-spin"} />
                  ) : (
                    <Link2 aria-hidden />
                  )}
                  {resolved ? "Refresh summary" : "Summarize link"}
                </Button>
                {resolved && onEscalateLink && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="min-h-11 rounded-full"
                    disabled={busy}
                    onClick={() => void loadLink(block, true)}
                  >
                    Import full page
                  </Button>
                )}
              </div>
            )}
            {currentWork && (
              <p
                role={currentWork.failed ? "alert" : "status"}
                className={cn(
                  "text-sm text-muted-foreground",
                  currentWork.failed && "text-destructive"
                )}
              >
                {currentWork.message}
              </p>
            )}
          </div>
        );
      })}
      <div className="flex shrink-0 flex-wrap items-center gap-inline-sm">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11 rounded-full text-xs text-muted-foreground"
          onClick={() => append(createTextBlock())}
        >
          <Plus aria-hidden />
          Add text block
        </Button>
        {onProcessLink && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="min-h-11 rounded-full text-xs text-muted-foreground"
            onClick={() => append(createLinkBlock())}
          >
            <Link2 aria-hidden />
            Add link block
          </Button>
        )}
      </div>
    </div>
  );
}
