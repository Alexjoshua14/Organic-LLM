"use client";

import type { StrataTextSourceNode } from "@/lib/schemas/strata";
import type { StrataNotepadBlock } from "@/lib/strata/notepad-blocks";

import { ExternalLink } from "lucide-react";
import { useMemo } from "react";

import { BlockNotepadSurface } from "@/components/strata/notepad/BlockNotepadSurface";
import { importUrl, summarizeSourceLink } from "@/lib/strata/client-imports";
import { assertSafePublicHttpsUrl } from "@/lib/strata/safe-url";
import { countStrataWords } from "@/lib/strata/text-sources";
import { STRATA_TEXT_SOURCE_BODY_MAX } from "@/lib/schemas/strata";

export function StrataNotepad({
  source,
  pageLength,
  pageId,
  localOnly,
  onTitleChange,
  blocks,
  onBlocksChange,
  onAppendNodes,
  reduceMotion,
}: {
  source: StrataTextSourceNode;
  pageLength: number;
  pageId: string;
  localOnly: boolean;
  onTitleChange: (value: string) => void;
  blocks: StrataNotepadBlock[];
  onBlocksChange: (blocks: StrataNotepadBlock[]) => void;
  onAppendNodes: (nodes: StrataTextSourceNode[]) => void;
  reduceMotion: boolean | null;
}) {
  const left = STRATA_TEXT_SOURCE_BODY_MAX - pageLength;
  const nearLimit = left < STRATA_TEXT_SOURCE_BODY_MAX / 10;
  const count = useMemo(
    () => (nearLimit ? 0 : countStrataWords(source.body)),
    [source.body, nearLimit]
  );
  const url = source.meta?.url && assertSafePublicHttpsUrl(source.meta.url);

  return (
    <div
      className="flex min-h-0 flex-1 flex-col gap-stack-xs"
      data-strata-notepad
      data-note-id={source.id}
    >
      <div className="flex shrink-0 items-center gap-inline-sm">
        <input
          aria-label="Note title"
          placeholder="Untitled note"
          value={source.title}
          maxLength={512}
          className="organic-focus min-h-11 min-w-0 flex-1 rounded-xl bg-transparent px-inset-md text-xl font-medium tracking-tight placeholder:text-muted-foreground focus-visible:bg-foreground/5 @lg:text-2xl"
          onChange={(event) => onTitleChange(event.target.value)}
        />
        <span className="shrink-0 pr-inset-md text-xs tabular-nums text-muted-foreground">
          {nearLimit ? (
            left < 0 ? (
              `${(-left).toLocaleString()} over limit`
            ) : (
              <>
                {left.toLocaleString()} <span className="sr-only">characters </span>left
              </>
            )
          ) : (
            `${count.toLocaleString()} ${count === 1 ? "word" : "words"}`
          )}
        </span>
      </div>
      {url && url.ok && (
        <a
          className="organic-focus inline-flex min-h-11 max-w-full items-center gap-inline-sm self-start rounded-lg px-inset-md text-sm text-muted-foreground hover:text-foreground"
          href={url.href}
          rel="noopener noreferrer"
          target="_blank"
        >
          <span className="truncate">{url.hostname}</span>
          <ExternalLink className="size-4 shrink-0" aria-hidden />
        </a>
      )}
      <BlockNotepadSurface
        blocks={blocks}
        reduceMotion={reduceMotion}
        onBlocksChange={onBlocksChange}
        onProcessLink={
          localOnly
            ? undefined
            : ({ blockId, url, signal, onStatus }) =>
                summarizeSourceLink({ pageId, noteId: source.id, blockId, url }, signal, onStatus)
        }
        onEscalateLink={
          localOnly
            ? undefined
            : async ({ url, signal }) => {
                const node = await importUrl(pageId, url, signal);

                if (!signal.aborted) onAppendNodes([node]);
              }
        }
      />
    </div>
  );
}
