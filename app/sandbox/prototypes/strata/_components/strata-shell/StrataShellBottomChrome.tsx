"use client";

import type { StrataMainTab, SourceDocLayout } from "./strata-shell-model";
import type { generationState } from "@/lib/strata/editor-document";

import {
  BookOpenText,
  ChevronDown,
  Columns2,
  NotebookPen,
  PanelsTopLeft,
  Settings2,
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
    ["work", "Work", PanelsTopLeft],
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
                compact ? "size-11" : "px-inset-sm @3xl:px-inset-lg",
                selected
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground"
              )}
              onClick={() => {
                if (key === "settings" || key === "synthesis" || key === "work") setActiveTab(key);
                else {
                  setLayout(key);
                  setActiveTab("source");
                }
              }}
            >
              <Icon
                aria-hidden
                className={cn(
                  "size-4 shrink-0",
                  !compact && key !== "work" && "@2xl:hidden @4xl:block",
                  key === "work" && "hidden @4xl:block"
                )}
              />
              {!compact && (
                <span className={key === "work" ? "" : "hidden @2xl:inline"}>{label}</span>
              )}
            </button>
          );
        })}
      </nav>
      {isGenerating ? (
        <Button variant="outline" className="min-h-11 rounded-full" onClick={onStop}>
          <Square />
          Stop
        </Button>
      ) : activeTab !== "work" && activeTab !== "settings" && state !== "empty" ? (
        state === "long" ? (
          <p className="text-xs text-destructive" role="alert">
            Shorten sources to generate.
          </p>
        ) : hasSynthesis ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant={state === "changed" ? "default" : "outline"}
                className="min-h-11 rounded-full"
              >
                Update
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
