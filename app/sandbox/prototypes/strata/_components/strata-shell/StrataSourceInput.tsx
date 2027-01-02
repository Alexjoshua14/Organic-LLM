"use client";

import type { ReactNode, RefObject } from "react";
import type { StrataTextSourceNode } from "@/lib/schemas/strata";
import type { StrataImportDraft, StrataIngestMode } from "./strata-shell-model";

import { regular_spring_config, snapshot } from "@organic-llm/morph-physics";
import { useMorphPhysics } from "@organic-llm/morph-physics/react";
import { useEffect, useLayoutEffect, useRef } from "react";
import { NotebookPen, ClipboardPaste, ExternalLink, FileUp, Link2, Search } from "lucide-react";

import { StrataSourceIngestPanels } from "./StrataSourceIngestBar";
import { strataSourceIcons } from "./StrataTextSourceCard";

import { useStrataGlass } from "./strata-embed";

import { assertSafePublicHttpsUrl } from "@/lib/strata/safe-url";
import { getStrataTextSourceTypeLabel, isEmptyStrataSource } from "@/lib/strata/text-sources";
import { cn } from "@/lib/utils";

export type StrataSourceInputMode = "note" | StrataIngestMode;

const MODES = [
  ["note", "Note", NotebookPen],
  ["web", "Web", Search],
  ["url", "Link", Link2],
  ["files", "Files", FileUp],
  ["paste", "Paste", ClipboardPaste],
] as const;

/** Offered only while a source is empty: it picks how to fill it, not what a filled one is. */
function SourceTypeChooser({
  mode,
  onModeChange,
  localOnly,
  reduceMotion,
  takeFocus,
  onFocusTaken,
}: {
  mode: StrataSourceInputMode;
  onModeChange: (mode: StrataSourceInputMode) => void;
  localOnly: boolean;
  reduceMotion: boolean | null;
  takeFocus: boolean;
  onFocusTaken: () => void;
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

  useEffect(() => {
    if (!takeFocus) return;
    selected.current?.focus();
    onFocusTaken();
  }, [takeFocus, onFocusTaken]);

  useLayoutEffect(() => {
    if (!rail.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (selected.current && rail.current) reset(snapshot(selected.current, rail.current));
    });

    observer.observe(rail.current);

    return () => observer.disconnect();
  }, [reset]);

  return (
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
  );
}

/** What a filled source is, in the chooser's place and at its height, so typing doesn't shift the text. */
function SourceIdentity({ source }: { source: StrataTextSourceNode }) {
  const Icon = strataSourceIcons[source.kind];
  const url = source.meta?.url && assertSafePublicHttpsUrl(source.meta.url);

  return (
    <div className="flex shrink-0 items-center gap-inline-sm border-b border-border/40 px-inset-md pb-inset-sm text-sm">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="flex min-h-11 shrink-0 items-center font-medium">
        {getStrataTextSourceTypeLabel(source.kind)}
      </span>
      {url && url.ok && (
        <a
          className="organic-lumen-field focus-visible:bg-foreground/10 focus-visible:outline-hidden inline-flex min-h-11 min-w-0 items-center gap-inline-sm rounded-lg px-inset-sm text-muted-foreground hover:text-foreground"
          href={url.href}
          rel="noopener noreferrer"
          target="_blank"
        >
          <span className="truncate">{url.hostname}</span>
          <ExternalLink className="size-4 shrink-0" aria-hidden />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      )}
    </div>
  );
}

export function StrataSourceInput({
  source,
  mode,
  onModeChange,
  localOnly,
  pageId,
  reduceMotion,
  remaining,
  notepad,
  notice,
  takeFocus,
  onFocusTaken,
  importDraft,
  onAppendNodes,
  onPaste,
}: {
  source: StrataTextSourceNode;
  mode: StrataSourceInputMode;
  onModeChange: (mode: StrataSourceInputMode) => void;
  localOnly: boolean;
  pageId: string;
  reduceMotion: boolean | null;
  remaining: number;
  notepad: ReactNode;
  /** Shown above a filled source. */
  notice: ReactNode;
  /** Moves focus to the type chooser once it is on screen. */
  takeFocus: boolean;
  onFocusTaken: () => void;
  importDraft: RefObject<StrataImportDraft | null>;
  onAppendNodes: (nodes: StrataTextSourceNode[]) => void;
  onPaste: (text: string) => void;
}) {
  const empty = isEmptyStrataSource(source);
  const surface = useStrataGlass();

  return (
    <section
      aria-label="Source editor"
      className={cn(
        surface,
        "@container/editor flex min-h-0 min-w-0 flex-1 flex-col gap-stack-sm overflow-y-auto overscroll-y-contain rounded-3xl p-inset-sm @lg:p-inset-md"
      )}
    >
      {empty ? (
        <SourceTypeChooser
          mode={mode}
          onModeChange={onModeChange}
          localOnly={localOnly}
          reduceMotion={reduceMotion}
          takeFocus={takeFocus}
          onFocusTaken={onFocusTaken}
        />
      ) : (
        <>
          <SourceIdentity source={source} />
          {notice}
        </>
      )}
      {!empty || mode === "note" ? (
        notepad
      ) : (
        <StrataSourceIngestPanels
          key={mode}
          pageId={pageId}
          mode={mode}
          remaining={remaining}
          importDraft={importDraft}
          onAppendNodes={onAppendNodes}
          onPaste={onPaste}
        />
      )}
    </section>
  );
}
