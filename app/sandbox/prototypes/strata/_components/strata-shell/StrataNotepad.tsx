"use client";

import type { StrataTextSourceNode } from "@/lib/schemas/strata";
import type { StrataNotepadBlock } from "@/lib/strata/notepad-blocks";

import { useMemo } from "react";

import { StrataTitleField } from "./StrataTitleField";

import { BlockNotepadSurface } from "@/components/strata/notepad/BlockNotepadSurface";
import { importUrl, summarizeSourceLink } from "@/lib/strata/client-imports";
import {
  countStrataWords,
  getStrataTextSourceTypeLabel,
  untitledStrataSource,
  webSourceGap,
} from "@/lib/strata/text-sources";
import { STRATA_TEXT_SOURCE_BODY_MAX } from "@/lib/schemas/strata";

export function StrataNotepad({
  source,
  pageLength,
  pageId,
  localOnly,
  onTitleChange,
  blocks,
  onBlocksChange,
  focusRequest,
  onAppendNodes,
  reduceMotion,
}: {
  source: StrataTextSourceNode;
  pageLength: number;
  pageId: string;
  localOnly: boolean;
  onTitleChange: (value: string) => void;
  blocks: StrataNotepadBlock[];
  /** False when the page has no room for the change. */
  onBlocksChange: (blocks: StrataNotepadBlock[]) => boolean;
  /** A new object puts the caret in the note. */
  focusRequest: object | null;
  onAppendNodes: (nodes: StrataTextSourceNode[]) => void;
  reduceMotion: boolean | null;
}) {
  const left = STRATA_TEXT_SOURCE_BODY_MAX - pageLength;
  const nearLimit = left < STRATA_TEXT_SOURCE_BODY_MAX / 10;
  const count = useMemo(
    () => (nearLimit ? 0 : countStrataWords(source.body)),
    [source.body, nearLimit]
  );

  return (
    // On a short screen the editor card scrolls, rather than squeezing the text out of it.
    <div
      className="flex min-h-64 flex-1 flex-col gap-stack-xs"
      data-strata-notepad
      data-note-id={source.id}
    >
      <div className="flex shrink-0 items-start gap-inline-sm">
        <StrataTitleField
          label={`${getStrataTextSourceTypeLabel(source.kind)} title`}
          placeholder={untitledStrataSource(source.kind)}
          value={source.title}
          onChange={onTitleChange}
          className="min-w-0 flex-1 px-inset-md @lg:text-2xl"
        />
        <span className="flex min-h-11 shrink-0 items-center pr-inset-md text-xs tabular-nums text-muted-foreground">
          {nearLimit ? (
            left < 0 ? (
              `${(-left).toLocaleString()} over limit`
            ) : (
              <>
                {left.toLocaleString()} <span className="sr-only">characters </span>left
              </>
            )
          ) : webSourceGap(source) === "link" ? (
            "Link only"
          ) : (
            `${count.toLocaleString()} ${count === 1 ? "word" : "words"}`
          )}
        </span>
      </div>
      <BlockNotepadSurface
        blocks={blocks}
        reduceMotion={reduceMotion}
        focusRequest={focusRequest}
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
