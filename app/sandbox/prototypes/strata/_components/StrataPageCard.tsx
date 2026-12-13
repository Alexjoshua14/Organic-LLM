"use client";

import Link from "next/link";
import { ArrowUpRight, CloudOff, Sparkles } from "lucide-react";

import { StrataContour } from "./StrataContour";

import { Button } from "@/components/third-party/ui/button";
import { isUntitledStrataTitle, type StrataPage } from "@/lib/schemas/strata";
import { formatRecentCalendarDate } from "@/lib/format/stringFormatting";

export function StrataPageCard({
  page,
  deviceOnly,
  isGeneratingTitle,
  disabled,
  onGenerateTitle,
}: {
  page: StrataPage;
  deviceOnly: boolean;
  isGeneratingTitle: boolean;
  disabled: boolean;
  onGenerateTitle: () => void;
}) {
  return (
    <li className="flex min-w-0 items-center gap-inline-sm border-t border-border/50 py-inset-sm">
      <Link
        prefetch={false}
        className="organic-focus organic-lumen-interactive group flex min-w-0 flex-1 items-center gap-inline-md rounded-xl py-inset-md pr-inset-sm @lg:gap-inline-lg @lg:px-inset-md"
        href={`/sandbox/prototypes/strata/${page.id}`}
      >
        <StrataContour
          seed={page.id}
          small
          className="h-8 w-12 shrink-0 opacity-80 group-hover:opacity-100 @lg:h-10 @lg:w-20"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-stack-xs @3xl:flex-row @3xl:items-center @3xl:justify-between @3xl:gap-inline-lg">
          <h3
            className="min-w-0 truncate text-base font-medium tracking-tight @lg:text-lg"
            title={page.title}
          >
            {page.title}
          </h3>
          <span className="flex shrink-0 flex-wrap items-center gap-inline-sm text-xs text-muted-foreground @lg:text-sm">
            {deviceOnly && (
              <span className="inline-flex items-center gap-inline-sm">
                <CloudOff className="size-4" aria-hidden />
                On device
              </span>
            )}
            <time suppressHydrationWarning dateTime={page.updated_at}>
              {formatRecentCalendarDate(page.updated_at)}
            </time>
          </span>
        </div>
        <ArrowUpRight
          className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
          aria-hidden
        />
      </Link>
      {isUntitledStrataTitle(page.title) && (
        <Button
          type="button"
          disabled={disabled}
          onClick={onGenerateTitle}
          variant="outline"
          className="min-h-11 min-w-11 rounded-full"
          aria-label="Generate title"
          title="Generate title"
        >
          <Sparkles aria-hidden />
          <span className="hidden @lg:inline">
            {isGeneratingTitle ? "Naming…" : "Generate title"}
          </span>
        </Button>
      )}
    </li>
  );
}
