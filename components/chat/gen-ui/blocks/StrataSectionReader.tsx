"use client";

import type { StrataHost } from "./StrataPage";
import type { StrataSectionBlock } from "@/lib/schemas/gen-ui/strata-page";

import { useEffect, useState } from "react";
import { Copy, Download, Ellipsis, Maximize2, Move, PencilLine } from "lucide-react";

import { openStageStrataPage } from "@/app/sandbox/prototypes/jev-stage/strata-action";
import { StrataReader } from "@/app/sandbox/prototypes/strata/_components/strata-shell/StrataReader";
import { Button } from "@/components/third-party/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/third-party/ui/dropdown-menu";
import { sampleStrataPage } from "@/lib/sandbox/gen-ui-strata-sample";
import { STRATA_SECTIONS } from "@/lib/schemas/gen-ui/strata-page";
import { findStrataSource } from "@/lib/strata/text-sources";

type SavedSection = Extract<Awaited<ReturnType<typeof openStageStrataPage>>, { content: string }>;

function SectionHeader({
  title,
  onExpand,
  onEdit,
  onArrange,
  hasText,
  copy,
  download,
}: {
  title: string;
  onExpand?: () => void;
  onEdit?: () => void;
  onArrange?: () => void;
  hasText: boolean;
  copy: () => Promise<void>;
  download: () => void;
}) {
  return (
    <div
      data-strata-reader-actions
      className="flex min-h-11 shrink-0 items-center border-b border-border/40 pb-inset-sm"
    >
      <h2
        className="min-w-0 flex-1 truncate pl-inset-sm text-sm font-medium @sm/reader:text-lg"
        title={title}
      >
        {title}
      </h2>
      <div className="-mr-inset-sm flex shrink-0 items-center text-muted-foreground">
        {onExpand ? (
          <Button
            variant="ghost"
            size="icon"
            className="size-11 rounded-full"
            aria-label={`Open Strata page, ${title}`}
            title="Focus this section"
            onClick={onExpand}
          >
            <Maximize2 aria-hidden />
          </Button>
        ) : onEdit ? (
          <Button
            variant="ghost"
            size="icon"
            className="size-11 rounded-full"
            aria-label="Open editor"
            title="Open editor"
            onClick={onEdit}
          >
            <PencilLine aria-hidden />
          </Button>
        ) : null}
        {(hasText || onArrange || (onExpand && onEdit)) && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-11 rounded-full"
                aria-label="Section actions"
                title="Section actions"
              >
                <Ellipsis aria-hidden />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {onExpand && onEdit && (
                <DropdownMenuItem className="min-h-11" onSelect={onEdit}>
                  <PencilLine aria-hidden /> Open editor
                </DropdownMenuItem>
              )}
              {onArrange && (
                <DropdownMenuItem className="min-h-11" onSelect={onArrange}>
                  <Move aria-hidden /> Arrange
                </DropdownMenuItem>
              )}
              {hasText && (
                <>
                  <DropdownMenuItem className="min-h-11" onSelect={() => void copy()}>
                    <Copy aria-hidden /> Copy Markdown
                  </DropdownMenuItem>
                  <DropdownMenuItem className="min-h-11" onSelect={download}>
                    <Download aria-hidden /> Download Markdown
                  </DropdownMenuItem>
                </>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
    </div>
  );
}

export default function StrataSectionReader({
  block,
  host,
  onEdit,
  onExpand,
}: {
  block: StrataSectionBlock;
  host: StrataHost;
  onEdit?: () => void;
  onExpand?: () => void;
}) {
  const { section, sourceId, pageId, revision } = block;
  const stage = host.kind === "stage" ? host : undefined;
  const { visible, widgetId, onTitleChange } = stage ?? {};
  const [saved, setSaved] = useState<SavedSection | null>(() => {
    if (host.kind !== "sample") return null;
    const sample = sampleStrataPage();
    const source = sourceId
      ? findStrataSource(sample.sections.raw_text.contentJson, sourceId)
      : undefined;

    return {
      pageId,
      section,
      title: sample.page.title,
      revision,
      ...(source ? { sourceId: source.id, sourceTitle: source.title } : {}),
      content: sourceId ? (source?.body ?? "") : sample.sections[section].content,
      readOnly: true,
    };
  });
  const [failed, setFailed] = useState(false);
  const loaded = saved?.revision ?? -1;

  useEffect(() => {
    if (!visible || !widgetId || failed || loaded >= revision) return;
    let current = true;

    void openStageStrataPage(widgetId, section, sourceId)
      .then((result) => {
        if (!current) return;
        if (
          !result ||
          !("content" in result) ||
          result.pageId !== pageId ||
          result.section !== section ||
          result.sourceId !== sourceId ||
          result.revision < revision
        ) {
          setSaved(null);
          setFailed(true);

          return;
        }
        onTitleChange?.(result.title);
        setSaved(result);
      })
      .catch(() => {
        if (current) setFailed(true);
      });

    return () => {
      current = false;
    };
  }, [visible, widgetId, pageId, section, sourceId, revision, loaded, failed, onTitleChange]);

  return (
    <div data-strata-reader className="flex h-full min-h-0 min-w-0 flex-col gap-stack-sm">
      {failed && (
        <div className="flex flex-wrap items-center gap-inline-sm p-inset-sm" role="alert">
          {saved ? "Couldn’t refresh this section." : "This section couldn’t be opened."}
          <Button variant="outline" className="min-h-11" onClick={() => setFailed(false)}>
            Try again
          </Button>
        </div>
      )}
      {saved ? (
        <StrataReader
          label={sourceId ? "Notepad" : STRATA_SECTIONS[section].label}
          markdown={saved.content}
          empty="There’s no saved text in this section yet."
          renderHeader={(actions) => (
            <SectionHeader
              {...actions}
              title={sourceId ? saved.sourceTitle?.trim() || "Untitled note" : saved.title}
              onExpand={onExpand}
              onEdit={!saved.readOnly ? onEdit : undefined}
              onArrange={stage?.arrange}
            />
          )}
        />
      ) : (
        !failed && (
          <p className="p-inset-md text-muted-foreground" role="status">
            Opening section…
          </p>
        )
      )}
    </div>
  );
}
