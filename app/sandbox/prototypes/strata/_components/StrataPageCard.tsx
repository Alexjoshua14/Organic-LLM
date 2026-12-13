"use client";

import Link from "next/link";
import { ArrowUpRight, Sparkles } from "lucide-react";

import { StrataPageMark } from "./StrataPageMark";

import { Button } from "@/components/third-party/ui/button";
import { isUntitledStrataTitle, type StrataPage } from "@/lib/schemas/strata";
import { formatStrataLibraryDate } from "@/lib/strata/library-presentation";
import { cn } from "@/lib/utils";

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
  const untitled = isUntitledStrataTitle(page.title);
  const dateLabel = formatStrataLibraryDate(page.updated_at);

  return (
    <li className="border-t border-border/50 first:border-t-0">
      <div className="flex min-w-0 items-stretch gap-inline-xs @lg:gap-inline-sm">
        <Link
          prefetch={false}
          href={`/sandbox/prototypes/strata/${page.id}`}
          className={cn(
            "organic-focus organic-lumen-interactive group",
            "grid min-h-11 min-w-0 flex-1 items-center gap-inline-md rounded-xl py-inset-md pl-inset-sm pr-inset-md",
            "grid-cols-[auto_minmax(0,1fr)] @3xl:grid-cols-[auto_minmax(0,1fr)_auto_auto]"
          )}
        >
          <StrataPageMark title={page.title} deviceOnly={deviceOnly} />
          <div className="min-w-0 space-y-stack-xs">
            <h3
              className="truncate text-base font-medium tracking-tight text-foreground @lg:text-lg"
              title={page.title}
            >
              {page.title}
            </h3>
            <p className="flex flex-wrap items-center gap-inline-sm text-xs text-muted-foreground @3xl:hidden">
              {deviceOnly && <span>On device</span>}
              <time suppressHydrationWarning dateTime={page.updated_at}>
                {dateLabel}
              </time>
            </p>
          </div>
          <time
            suppressHydrationWarning
            dateTime={page.updated_at}
            className="hidden w-40 truncate text-right text-sm tabular-nums text-muted-foreground @3xl:block"
          >
            {dateLabel}
          </time>
          <span className="hidden items-center justify-end gap-inline-sm @3xl:flex">
            {deviceOnly && (
              <span className="text-xs tracking-wide text-muted-foreground uppercase">Device</span>
            )}
            <ArrowUpRight
              className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground group-focus-visible:text-foreground"
              aria-hidden
            />
          </span>
        </Link>
        {untitled && (
          <Button
            type="button"
            disabled={disabled}
            onClick={onGenerateTitle}
            variant="ghost"
            size="icon"
            className="organic-lumen-interactive my-auto size-11 shrink-0 rounded-xl"
            aria-label={isGeneratingTitle ? "Naming page" : "Generate title"}
            title={isGeneratingTitle ? "Naming…" : "Generate title"}
          >
            <Sparkles aria-hidden className={cn(isGeneratingTitle && "animate-pulse")} />
          </Button>
        )}
      </div>
    </li>
  );
}
