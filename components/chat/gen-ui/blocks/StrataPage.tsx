"use client";

import type { StageView } from "@/lib/stage/view-schema";
import type { StrataSectionKey } from "@/lib/schemas/strata";

import { ArrowUpRight, NotebookPen } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";

import { glass } from "@/components/design-system/primitives";
import {
  STRATA_PAGE_FALLBACK,
  STRATA_SECTIONS,
  type StrataBlock,
  type StrataPageBlock,
} from "@/lib/schemas/gen-ui/strata-page";
import { cn } from "@/lib/utils";

export type StrataHost =
  | { kind: "sample" }
  | {
      kind: "stage";
      widgetId: string;
      title: string;
      focused: boolean;
      visible: boolean;
      arrange: () => void;
      select: (view: StageView) => void;
      onTitleChange?: (title: string) => void;
      sourceId?: string;
      readSection?: (section: StrataSectionKey, sourceId?: string) => void;
    };

const loading = () => (
  <p className="p-inset-md text-muted-foreground" role="status">
    Opening Strata…
  </p>
);
const Editor = dynamic(() => import("./StrataPageEditor"), { ssr: false, loading });
const Reader = dynamic(() => import("./StrataSectionReader"), { ssr: false, loading });

export function StrataPage({
  block,
  partial,
  strataHost: host,
}: {
  block: StrataBlock;
  partial?: boolean;
  strataHost?: StrataHost;
}) {
  if (!host || partial) return <p>{STRATA_PAGE_FALLBACK}</p>;
  if (host.kind === "sample")
    return block.type === "strata-section" ? (
      <Reader key={block.sourceId ?? block.section} block={block} host={host} />
    ) : (
      <Editor key={block.view} block={block} host={host} />
    );

  return <PagePiece key={block.pageId} block={block} host={host} />;
}

function PagePiece({
  block,
  host,
}: {
  block: StrataBlock;
  host: Extract<StrataHost, { kind: "stage" }>;
}) {
  // Keep manual choices across saves. An explicit request, even for the same
  // section, takes precedence over the local choice made before it.
  const [choice, setChoice] = useState<{
    requestId?: string;
    section: StrataSectionKey;
    sourceId?: string;
    edit?: boolean;
  }>();
  const selection =
    choice && choice.requestId === block.displayRequestId
      ? choice
      : block.type === "strata-section"
        ? { section: block.section, sourceId: block.sourceId, edit: false }
        : null;
  const readSection = (section: StrataSectionKey, sourceId?: string) =>
    setChoice({ requestId: block.displayRequestId, section, sourceId });
  const focus = () => host.select({ kind: "piece", id: host.widgetId });
  const [title, setTitle] = useState(host.title);
  // Only one editor can own shortcuts. Readers can share the board and scroll independently.
  const editing = host.focused && (!selection || !!selection.edit);
  const [visitedEditor, setVisitedEditor] = useState(editing);

  if (editing && !visitedEditor) setVisitedEditor(true);

  const editorBlock: StrataPageBlock =
    block.type === "strata-page"
      ? block
      : {
          type: "strata-page",
          version: 1,
          pageId: block.pageId,
          revision: block.revision,
          displayRequestId: block.displayRequestId,
          view: STRATA_SECTIONS[block.section].view,
        };

  return (
    <>
      {!host.focused && !selection && (
        <button
          type="button"
          aria-label={`Open Strata page, ${title}`}
          onClick={focus}
          className={cn(
            glass(),
            "organic-focus organic-lumen-interactive flex w-full min-w-0 flex-col gap-stack-sm rounded-2xl p-inset-lg text-left focus-visible:bg-muted"
          )}
        >
          <span className="inline-flex items-center gap-inline-sm text-sm text-muted-foreground">
            <NotebookPen aria-hidden className="size-4" /> Strata
          </span>
          <span className="line-clamp-2 max-w-full font-commissioner text-xl wrap-anywhere">
            {title}
          </span>
          <span className="inline-flex items-center gap-inline-sm text-sm">
            Open page <ArrowUpRight aria-hidden className="size-4" />
          </span>
        </button>
      )}
      {selection && !editing && (
        <Reader
          key={selection.sourceId ?? selection.section}
          block={{
            type: "strata-section",
            version: 1,
            pageId: block.pageId,
            revision: block.revision,
            section: selection.section,
            sourceId: selection.sourceId,
          }}
          host={{ ...host, onTitleChange: setTitle }}
          onExpand={
            host.focused
              ? undefined
              : () => {
                  readSection(selection.section, selection.sourceId);
                  focus();
                }
          }
          onEdit={() => {
            setChoice({ ...selection, requestId: block.displayRequestId, edit: true });
            if (!host.focused) focus();
          }}
        />
      )}
      {visitedEditor && (
        <div hidden={!editing} inert={!editing} className="h-full min-h-0">
          <Editor
            block={editorBlock}
            host={{
              ...host,
              focused: editing,
              onTitleChange: setTitle,
              readSection,
              sourceId: selection?.sourceId,
            }}
          />
        </div>
      )}
    </>
  );
}
