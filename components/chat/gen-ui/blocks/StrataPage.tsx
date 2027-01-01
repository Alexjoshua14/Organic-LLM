"use client";

import type { StageView } from "@/lib/stage/view-schema";
import type { StrataSectionKey } from "@/lib/schemas/strata";

import { ArrowUpRight, NotebookPen } from "lucide-react";
import dynamic from "next/dynamic";
import { useState } from "react";

import {
  STRATA_PAGE_FALLBACK,
  STRATA_SECTIONS,
  type StrataBlock,
  type StrataPageBlock,
} from "@/lib/schemas/gen-ui/strata-page";

export type StrataHost =
  | { kind: "sample" }
  | {
      kind: "stage";
      widgetId: string;
      title: string;
      focused: boolean;
      select: (view: StageView) => void;
      onTitleChange?: (title: string) => void;
      readSection?: (section: StrataSectionKey) => void;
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
      <Reader key={block.section} block={block} host={host} />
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
  const [choice, setChoice] = useState<{ requestId?: string; section: StrataSectionKey | null }>();
  const section =
    choice && choice.requestId === block.displayRequestId
      ? choice.section
      : block.type === "strata-section"
        ? block.section
        : null;
  const setSection = (next: StrataSectionKey | null) =>
    setChoice({ requestId: block.displayRequestId, section: next });
  const [title, setTitle] = useState(host.title);
  const editing = host.focused && !section;
  const [visitedEditor, setVisitedEditor] = useState(editing);
  const [visited, setVisited] = useState(host.focused);

  if (host.focused && !visited) setVisited(true);
  if (editing && !visitedEditor) setVisitedEditor(true);

  const editorBlock: StrataPageBlock =
    block.type === "strata-page"
      ? block
      : {
          type: "strata-page",
          version: 1,
          pageId: block.pageId,
          revision: block.revision,
          view: STRATA_SECTIONS[block.section].view,
        };

  return (
    <>
      {!host.focused && (
        <button
          type="button"
          aria-label={`Open Strata page, ${title}`}
          onClick={() => host.select({ kind: "piece", id: host.widgetId })}
          className="organic-focus organic-lumen-interactive flex w-full min-w-0 flex-col gap-stack-sm rounded-2xl bg-muted/40 p-inset-lg text-left hover:bg-muted focus-visible:bg-muted"
        >
          <span className="inline-flex items-center gap-inline-sm text-sm text-muted-foreground">
            <NotebookPen aria-hidden className="size-4" />{" "}
            {section ? STRATA_SECTIONS[section].label : "Strata"}
          </span>
          <span className="line-clamp-2 max-w-full font-commissioner text-xl wrap-anywhere">
            {title}
          </span>
          <span className="inline-flex items-center gap-inline-sm text-sm">
            {section ? "Read section" : "Open page"} <ArrowUpRight aria-hidden className="size-4" />
          </span>
        </button>
      )}
      {visited && section && (
        <div hidden={!host.focused} inert={!host.focused} className="h-full min-h-0">
          <Reader
            key={section}
            block={{
              type: "strata-section",
              version: 1,
              pageId: block.pageId,
              revision: block.revision,
              section,
            }}
            host={{ ...host, onTitleChange: setTitle }}
            onEdit={() => setSection(null)}
          />
        </div>
      )}
      {visitedEditor && (
        <div hidden={!editing} inert={!editing} className="h-full min-h-0">
          <Editor
            block={editorBlock}
            host={{ ...host, focused: editing, onTitleChange: setTitle, readSection: setSection }}
          />
        </div>
      )}
    </>
  );
}
