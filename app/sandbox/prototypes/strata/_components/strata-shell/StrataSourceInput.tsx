"use client";

import type { ReactNode } from "react";
import type { StrataTextSourceNode } from "@/lib/schemas/strata";

import { regular_spring_config, snapshot } from "@organic-llm/morph-physics";
import { useMorphPhysics } from "@organic-llm/morph-physics/react";
import { useLayoutEffect, useRef } from "react";
import { NotebookPen, ClipboardPaste, FileUp, Link2, Search } from "lucide-react";

import { StrataSourceIngestPanels, type StrataIngestMode } from "./StrataSourceIngestBar";

import { glass } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

export type StrataSourceInputMode = "note" | StrataIngestMode;

const MODES = [
  ["note", "Note", NotebookPen],
  ["web", "Web", Search],
  ["url", "Link", Link2],
  ["files", "Files", FileUp],
  ["paste", "Paste", ClipboardPaste],
] as const;

export function StrataSourceInput({
  mode,
  onModeChange,
  localOnly,
  pageId,
  reduceMotion,
  remaining,
  notepad,
  onAppendNodes,
  onPaste,
}: {
  mode: StrataSourceInputMode;
  onModeChange: (mode: StrataSourceInputMode) => void;
  localOnly: boolean;
  pageId: string;
  reduceMotion: boolean | null;
  remaining: number;
  notepad: ReactNode;
  onAppendNodes: (nodes: StrataTextSourceNode[]) => void;
  onPaste: (text: string) => void;
}) {
  const rail = useRef<HTMLDivElement>(null);
  const selected = useRef<HTMLButtonElement>(null);
  const previous = useRef(mode);
  const { elementRef, reset, morphTo } = useMorphPhysics({ config: regular_spring_config });

  // Only the selected segment moves. The writing surface keeps native sizing,
  // scrolling and caret positioning, including with a mobile keyboard open.
  useLayoutEffect(() => {
    if (!rail.current || !selected.current) return;
    const vector = snapshot(selected.current, rail.current);

    if (reduceMotion || previous.current === mode) reset(vector);
    else morphTo(vector);
    previous.current = mode;
  }, [mode, reduceMotion, reset, morphTo]);

  useLayoutEffect(() => {
    if (!rail.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (selected.current && rail.current) reset(snapshot(selected.current, rail.current));
    });

    observer.observe(rail.current);

    return () => observer.disconnect();
  }, [reset]);

  return (
    <section
      aria-label="Source editor"
      className={cn(
        glass({ opaque: true }),
        "@container/editor flex min-h-0 min-w-0 flex-1 flex-col gap-stack-sm rounded-3xl p-inset-sm @lg:p-inset-md"
      )}
    >
      <div
        role="group"
        aria-label="Source type"
        className="relative flex shrink-0 items-center gap-inline-sm border-b border-border/40 pb-inset-sm"
        ref={rail}
      >
        <div
          ref={elementRef}
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 rounded-full bg-foreground/10"
        />
        {MODES.map(([key, label, Icon]) => {
          if (localOnly && (key === "url" || key === "web")) return null;
          const active = key === mode;

          return (
            <button
              key={key}
              type="button"
              aria-pressed={active}
              aria-label={label}
              title={label}
              ref={active ? selected : undefined}
              className={cn(
                "organic-focus organic-lumen-interactive relative inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-inline-sm rounded-full text-sm font-medium",
                active ? "text-foreground" : "text-muted-foreground hover:text-foreground"
              )}
              onClick={() => onModeChange(active ? "note" : key)}
            >
              <Icon className="size-4 shrink-0" aria-hidden />
              <span className="hidden @lg/editor:inline">{label}</span>
            </button>
          );
        })}
      </div>
      {mode === "note" ? (
        notepad
      ) : (
        <StrataSourceIngestPanels
          key={mode}
          pageId={pageId}
          mode={mode}
          remaining={remaining}
          onAppendNodes={onAppendNodes}
          onPaste={onPaste}
        />
      )}
    </section>
  );
}
