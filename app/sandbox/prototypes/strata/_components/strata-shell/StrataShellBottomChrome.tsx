"use client";

import type { StrataMainTab, SourceDocLayout } from "./strata-shell-model";
import type { generationState } from "@/lib/strata/editor-document";

import {
  BookOpenText,
  ChevronDown,
  Columns2,
  NotebookPen,
  Settings2,
  Square,
  TextAlignStart,
} from "lucide-react";

import { StrataSelectedView } from "./StrataSelectedView";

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
  reduceMotion,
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
  reduceMotion: boolean | null;
  onGenerate: (overwrite?: boolean) => void;
  onStop: () => void;
}) {
  const view = activeTab === "source" ? layout : activeTab;
  const views = [
    ["raw", "Sources", NotebookPen],
    ["refined", "Refined", TextAlignStart],
    ["split", "Compare", Columns2],
    ["synthesis", "Synthesis", BookOpenText],
    ["settings", "Settings", Settings2],
  ] as const;

  return (
    // The views keep their own centred column, or the bottom row on narrow pages, so an action that
    // appears, disappears or changes its label never moves them.
    <footer className="sticky bottom-0 z-10 grid shrink-0 grid-cols-1 items-center justify-items-center gap-x-inline-lg gap-y-stack-sm pb-[env(safe-area-inset-bottom)] @3xl:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] @3xl:justify-items-start">
      <nav
        className={cn(
          glass({ opaque: true }),
          "relative order-last flex max-w-full items-center gap-inline-sm rounded-2xl p-1 @3xl:order-none @3xl:col-start-2"
        )}
        aria-label="Page views"
      >
        <StrataSelectedView reduceMotion={reduceMotion} view={view} />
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
                "organic-focus organic-lumen-interactive relative inline-flex min-h-11 min-w-0 items-center justify-center gap-inline-sm rounded-xl text-xs font-medium sm:text-sm",
                compact ? "size-11 shrink-0" : "px-inset-sm sm:px-inset-lg",
                selected ? "text-foreground" : "text-muted-foreground hover:text-foreground"
              )}
              onClick={() => {
                if (key === "settings" || key === "synthesis") setActiveTab(key);
                else {
                  setLayout(key);
                  setActiveTab("source");
                }
              }}
            >
              <Icon aria-hidden className={cn("size-4 shrink-0", !compact && "hidden sm:block")} />
              {!compact && label}
            </button>
          );
        })}
      </nav>
      {isGenerating ? (
        <Button variant="outline" className="min-h-11 rounded-full" onClick={onStop}>
          <Square />
          Stop
        </Button>
      ) : activeTab !== "settings" && state !== "empty" ? (
        state === "long" ? (
          <p className="text-xs text-destructive" role="alert">
            Shorten sources to generate.
          </p>
        ) : hasSynthesis ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant={state === "current" ? "outline" : "default"}
                className="min-h-11 rounded-full"
              >
                {state === "current" ? "Regenerate" : "Update"}
                <ChevronDown aria-hidden />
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
          <Button className="min-h-11 rounded-full px-inset-xl" onClick={() => onGenerate(false)}>
            Generate
          </Button>
        )
      ) : null}
    </footer>
  );
}
