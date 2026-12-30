import type { ReactNode } from "react";
import type { Layout, Scene } from "../_lib/scenes";

import { ArrowLeft, Check, ChevronDown, RotateCcw } from "lucide-react";
import Link from "next/link";

import { layouts, scenes } from "../_lib/scenes";

import { glass } from "@/components/design-system/primitives";
import { PrototypeAboutPanel } from "@/components/sandbox/PrototypeAboutPanel";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@/components/third-party/ui/dialog";
import { cn } from "@/lib/utils";

export const action =
  "organic-lumen-interactive organic-focus relative inline-flex min-h-11 shrink-0 cursor-pointer items-center justify-center gap-inline-sm rounded-full px-inset-md text-sm text-foreground";
export const selection = "bg-background font-medium shadow-sm dark:bg-foreground/10";
/** A control that floats over scrolling text, so its surface is solid in both themes. */
export const floating = "bg-background shadow-sm dark:bg-muted";

export function StudyDialog({
  trigger,
  title,
  description,
  children,
}: {
  trigger: ReactNode;
  title: string;
  description: string;
  children: ReactNode;
}) {
  return (
    <Dialog>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent
        className="max-h-11/12 w-11/12 max-w-md overflow-auto rounded-3xl border-0 p-inset-lg shadow-xl motion-reduce:animate-none sm:rounded-3xl sm:p-inset-xl"
        closeClassName={cn(
          action,
          "absolute right-2 top-2 size-11 p-0 opacity-100 focus:ring-0 focus:ring-offset-0"
        )}
        overlayClassName="bg-background/65 backdrop-blur-sm motion-reduce:animate-none"
      >
        <div className="space-y-1 pr-10">
          <DialogTitle className="text-lg font-medium">{title}</DialogTitle>
          <DialogDescription className="text-sm">{description}</DialogDescription>
        </div>
        {children}
      </DialogContent>
    </Dialog>
  );
}

type StudyProps = {
  layout: Layout;
  scene: Scene;
  changeLayout: (next: Layout) => void;
  changeScene: (next: Scene) => void;
  reset: () => void;
};

/**
 * Lab tools, not part of any layout. On a phone they shrink to one control floating beside the
 * layout, so they never add a row above it. The corner is clear whenever the content fits; longer
 * threads fade out beneath it.
 */
export function StudyControls({ layout, scene, changeLayout, changeScene, reset }: StudyProps) {
  const index = layouts.findIndex((entry) => entry.id === layout);
  const sceneButtons = scenes.map((entry) => (
    <button
      key={entry.id}
      type="button"
      aria-pressed={entry.id === scene}
      className={cn(
        action,
        "flex-1 px-2 text-xs",
        entry.id === scene ? selection : "text-muted-foreground"
      )}
      onClick={() => changeScene(entry.id)}
    >
      {entry.name}
    </button>
  ));

  return (
    <nav
      aria-label="Prototype controls"
      className="absolute right-inset-lg top-stack-xs z-30 flex shrink-0 items-center gap-inline-sm sm:static sm:mx-auto sm:w-full sm:max-w-6xl sm:px-inset-xl sm:py-stack-xs"
    >
      <StudyDialog
        title="Compare layouts"
        description="A local prototype. Messages, voice and team activity are simulated."
        trigger={
          <button
            type="button"
            className={cn(
              action,
              floating,
              "gap-inline-xs px-inset-md sm:bg-transparent sm:px-inset-sm sm:shadow-none lg:px-inset-lg dark:sm:bg-transparent"
            )}
            aria-label={`Compare layouts. Showing ${layouts[index].name}`}
          >
            <span className="hidden text-muted-foreground lg:inline">Arcadia</span>
            <span className="text-xs tabular-nums text-muted-foreground lg:hidden">
              0{index + 1}
            </span>
            <span className="hidden sm:inline lg:hidden">{layouts[index].name}</span>
            <ChevronDown className="size-4 text-muted-foreground" aria-hidden />
          </button>
        }
      >
        <div className="space-y-1">
          {layouts.map((entry, i) => (
            <DialogClose key={entry.id} asChild>
              <button
                type="button"
                aria-pressed={entry.id === layout}
                className={cn(
                  action,
                  "w-full justify-start gap-inline-md rounded-2xl py-inset-md text-left"
                )}
                onClick={() => changeLayout(entry.id)}
              >
                <span className="self-start text-xs tabular-nums text-muted-foreground">
                  0{i + 1}
                </span>
                <span className="flex-1">
                  <span className="block font-medium">{entry.name}</span>
                  <span className="mt-1 block text-sm text-muted-foreground">{entry.detail}</span>
                </span>
                {entry.id === layout ? <Check className="size-4" aria-hidden /> : null}
              </button>
            </DialogClose>
          ))}
        </div>
        <div>
          <p className="mb-stack-sm text-xs text-muted-foreground">
            Try the same scene in each layout
          </p>
          <div
            className="flex gap-1 rounded-full bg-muted/50 p-1"
            role="group"
            aria-label="Sample scene"
          >
            {sceneButtons.map((button) => (
              <DialogClose key={button.key} asChild>
                {button}
              </DialogClose>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-1">
          <Link href="/sandbox/prototypes" className={cn(action, "px-2")}>
            <ArrowLeft aria-hidden className="size-4" /> Prototypes
          </Link>
          <div className="flex items-center">
            <DialogClose asChild>
              <button type="button" className={cn(action, "px-2")} onClick={reset}>
                <RotateCcw aria-hidden className="size-4" /> Reset
              </button>
            </DialogClose>
            <div className="sm:hidden">
              <PrototypeAboutPanel slug="arcadia-shell" />
            </div>
          </div>
        </div>
      </StudyDialog>
      <div
        role="group"
        aria-label="Shell"
        className={cn(
          glass({ border: "none" }),
          "hidden items-center gap-1 rounded-full bg-muted/50 p-1 lg:flex"
        )}
      >
        {layouts.map((entry, i) => (
          <button
            key={entry.id}
            type="button"
            aria-pressed={entry.id === layout}
            className={cn(action, entry.id === layout ? selection : "text-muted-foreground")}
            onClick={() => changeLayout(entry.id)}
          >
            <span className="text-xs tabular-nums text-muted-foreground">0{i + 1}</span>
            {entry.name}
          </button>
        ))}
      </div>
      <div
        role="group"
        aria-label="Sample scene"
        className="hidden items-center gap-1 rounded-full bg-muted/50 p-1 sm:flex lg:ml-4"
      >
        {sceneButtons}
      </div>
      <div className="ml-auto hidden items-center gap-inline-sm sm:flex">
        <span className="text-xs text-muted-foreground">Simulation</span>
        <PrototypeAboutPanel slug="arcadia-shell" />
      </div>
    </nav>
  );
}
