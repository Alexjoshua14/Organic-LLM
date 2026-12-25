"use client";

import type { StrataTextSourceNode } from "@/lib/schemas/strata";

import {
  ArrowDown,
  ArrowUp,
  Clipboard,
  Ellipsis,
  FileText,
  Globe2,
  NotebookPen,
  Trash2,
} from "lucide-react";
import { memo } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/third-party/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import {
  getStrataTextSourceSynopsis,
  untitledStrataSource,
  webSourceGap,
} from "@/lib/strata/text-sources";

export const strataSourceIcons = {
  user_text: NotebookPen,
  clipboard: Clipboard,
  file: FileText,
  web_query: Globe2,
  url: Globe2,
};

export const StrataTextSourceCard = memo(function StrataTextSourceCard({
  source,
  index,
  total,
  active,
  onOpen,
  onMove,
  onRemove,
}: {
  source: StrataTextSourceNode;
  index: number;
  total: number;
  active: boolean;
  onOpen: (id: string) => void;
  onMove: (id: string, dir: -1 | 1) => void;
  onRemove: (source: StrataTextSourceNode) => void;
}) {
  const Icon = strataSourceIcons[source.kind];
  const title = source.title.trim() || untitledStrataSource(source.kind);
  const preview =
    webSourceGap(source) === "link"
      ? "Link only, no page text"
      : getStrataTextSourceSynopsis(source, 100);

  return (
    <li
      className={cn(
        "flex min-w-0 items-start gap-inline-sm rounded-xl",
        active ? "bg-foreground/10" : "text-muted-foreground"
      )}
    >
      <button
        type="button"
        aria-current={active || undefined}
        onClick={() => onOpen(source.id)}
        className="organic-focus organic-lumen-interactive flex min-h-11 min-w-0 flex-1 flex-col gap-stack-xs rounded-xl py-inset-md pl-inset-md text-left hover:text-foreground"
      >
        <span className="flex w-full items-center gap-inline-sm text-sm font-medium text-foreground">
          <Icon
            aria-hidden
            className={cn("size-4 shrink-0", active ? "text-accent-warm" : "text-muted-foreground")}
          />
          <span className="line-clamp-2 break-words">{title}</span>
        </span>
        <span className="line-clamp-2 break-words text-xs leading-relaxed text-muted-foreground">
          {preview || "Empty note"}
        </span>
      </button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            className="organic-focus organic-lumen-interactive flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
            type="button"
            aria-label={`Options for ${title}`}
          >
            <Ellipsis className="size-4" aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="rounded-xl p-inset-sm">
          <DropdownMenuItem
            className="min-h-11"
            disabled={index === 0}
            onSelect={() => onMove(source.id, -1)}
          >
            <ArrowUp />
            Move up
          </DropdownMenuItem>
          <DropdownMenuItem
            className="min-h-11"
            disabled={index === total - 1}
            onSelect={() => onMove(source.id, 1)}
          >
            <ArrowDown />
            Move down
          </DropdownMenuItem>
          <DropdownMenuItem className="min-h-11 text-destructive" onSelect={() => onRemove(source)}>
            <Trash2 />
            Remove source
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </li>
  );
});
