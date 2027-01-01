"use client";

import type { StrataMainTab, SourceDocLayout } from "./strata-shell-model";
import type { generationState } from "@/lib/strata/editor-document";

import {
  BookOpenText,
  ChevronDown,
  Columns2,
  NotebookPen,
  RefreshCw,
  Settings2,
  Sparkles,
  Square,
  TextAlignStart,
} from "lucide-react";

import { useStrataEmbed } from "./strata-embed";

import { glass } from "@/components/design-system/primitives";
import { Button } from "@/components/third-party/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/third-party/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export function StrataShellBottomChrome({
  activeTab,
  setActiveTab,
  layout,
  setLayout,
  state,
  hasSynthesis,
  isGenerating,
  onGenerate,
  onStop,
}: {
  activeTab: StrataMainTab;
  setActiveTab: (tab: StrataMainTab) => void;
  layout: SourceDocLayout;
  setLayout: (layout: SourceDocLayout) => void;
  state: ReturnType<typeof generationState>;
  hasSynthesis: boolean;
  isGenerating: boolean;
  onGenerate: (overwrite?: boolean) => void;
  onStop: () => void;
}) {
  const embed = useStrataEmbed();
  // Short pieces need the same height before and after the first keystroke.
  const action = cn("min-h-11 rounded-full", embed && "@max-lg:size-11 @max-lg:shrink-0");
  const actionLabel = embed ? "sr-only @lg:not-sr-only" : undefined;
  const view = activeTab === "source" ? layout : activeTab;
  const views = [
    ["raw", "Sources", NotebookPen],
    ["refined", "Refined", TextAlignStart],
    ["split", "Compare", Columns2],
    ["synthesis", "Synthesis", BookOpenText],
    ["settings", "Settings", Settings2],
  ] as const;

  return (
    <footer
      className={cn(
        "flex shrink-0 flex-wrap items-center justify-center gap-x-inline-lg gap-y-stack-sm",
        embed
          ? "@max-xs:gap-x-0 @xs:@max-lg:gap-x-inline-sm"
          : "sticky bottom-0 z-10 pb-[env(safe-area-inset-bottom)]"
      )}
    >
      <nav
        className={cn(
          glass({ opaque: true }),
          "flex max-w-full items-center gap-inline-sm rounded-full p-1",
          embed && "@max-xs:gap-0 @max-xs:p-0.5"
        )}
        aria-label="Page views"
      >
        {views.map(([key, label, Icon]) => {
          const selected = key === view;
          const compact = key === "settings" || key === "split";

          return (
            <button
              key={key}
              type="button"
              aria-label={label}
              aria-pressed={selected}
              title={label}
              className={cn(
                "organic-focus organic-lumen-interactive inline-flex min-h-11 min-w-0 items-center justify-center gap-inline-sm rounded-full text-xs font-medium sm:text-sm",
                compact
                  ? "size-11 shrink-0"
                  : embed
                    ? "w-11 @lg:w-auto @lg:px-inset-sm"
                    : "px-inset-sm sm:px-inset-lg",
                selected
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground"
              )}
              onClick={() => {
                if (key === "settings" || key === "synthesis") setActiveTab(key);
                else {
                  setLayout(key);
                  setActiveTab("source");
                }
              }}
            >
              <Icon
                aria-hidden
                className={cn("size-4 shrink-0", !compact && !embed && "hidden sm:block")}
              />
              {!compact && <span className={embed ? "hidden @lg:inline" : undefined}>{label}</span>}
            </button>
          );
        })}
      </nav>
      {isGenerating ? (
        <Button variant="outline" className={action} title="Stop" onClick={onStop}>
          <Square />
          <span className={actionLabel}>Stop</span>
        </Button>
      ) : embed?.kind !== "sample" && activeTab !== "settings" && state !== "empty" ? (
        state === "long" ? (
          <p className="text-xs text-destructive" role="alert">
            Shorten sources to generate.
          </p>
        ) : hasSynthesis ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant={state === "changed" ? "default" : "outline"}
                className={action}
                title="Update"
              >
                {embed && <RefreshCw aria-hidden className="@lg:hidden" />}
                <span className={actionLabel}>Update</span>
                <ChevronDown aria-hidden className={embed ? "hidden @lg:block" : undefined} />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="rounded-xl p-inset-sm">
              <DropdownMenuItem className="min-h-11" onSelect={() => onGenerate(false)}>
                <TextAlignStart />
                Refine only · keep synthesis
              </DropdownMenuItem>
              <DropdownMenuItem className="min-h-11" onSelect={() => onGenerate(true)}>
                <BookOpenText />
                Replace draft and synthesis
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        ) : (
          <Button
            className={cn(action, embed ? "@lg:px-inset-xl" : "px-inset-xl")}
            title="Generate"
            onClick={() => onGenerate(false)}
          >
            {embed && <Sparkles aria-hidden className="@lg:hidden" />}
            <span className={actionLabel}>Generate</span>
          </Button>
        )
      ) : null}
    </footer>
  );
}
