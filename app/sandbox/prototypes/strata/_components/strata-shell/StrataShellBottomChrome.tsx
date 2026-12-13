"use client";

import type { StrataMainTab, SourceDocLayout } from "./strata-shell-model";
import type { generationState } from "@/lib/strata/editor-document";

import {
  BookOpenText,
  ChevronDown,
  Columns2,
  NotebookPen,
  Settings2,
  Sparkles,
  Square,
  TextAlignStart,
} from "lucide-react";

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
  const view = activeTab === "source" ? layout : activeTab;
  const views = [
    ["raw", "Sources", NotebookPen],
    ["refined", "Refined", TextAlignStart],
    ["split", "Compare", Columns2],
    ["synthesis", "Synthesis", BookOpenText],
    ["settings", "Settings", Settings2],
  ] as const;

  return (
    <footer className="sticky bottom-0 z-10 flex shrink-0 flex-wrap items-center justify-center gap-x-inline-lg gap-y-stack-sm pb-[env(safe-area-inset-bottom)]">
      <nav
        className={cn(
          glass({ opaque: true }),
          "flex max-w-full items-center gap-inline-sm rounded-full p-1"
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
                compact ? "size-11 shrink-0" : "px-inset-sm sm:px-inset-lg",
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
                <Sparkles aria-hidden />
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
            <Sparkles aria-hidden />
            Generate
          </Button>
        )
      ) : null}
    </footer>
  );
}
