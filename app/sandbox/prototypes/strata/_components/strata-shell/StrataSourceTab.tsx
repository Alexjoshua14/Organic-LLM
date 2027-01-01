"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import type { SourceDocLayout, StrataImportDraft } from "./strata-shell-model";
import type { PageTextExtraction } from "./usePageTextExtraction";

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { FilePlus2, ListTree } from "lucide-react";
import { toast } from "sonner";

import { StrataSourceInput, type StrataSourceInputMode } from "./StrataSourceInput";
import { StrataTextSourcesList } from "./StrataTextSourcesList";
import { StrataNotepad } from "./StrataNotepad";
import { StrataWebSourceText } from "./StrataWebSourceText";
import { useStrataEmbed } from "./strata-embed";

import {
  STRATA_TEXT_SOURCES_MAX,
  type StrataPageWithSections,
  type StrataTextSourceNode,
} from "@/lib/schemas/strata";
import {
  addPageText,
  blocksForSource,
  editSources,
  newSource,
  readSources,
  storedSourceCount,
  type SourceCollection,
  type SourceEdit,
} from "@/lib/strata/editor-sources";
import { createTextBlock } from "@/lib/strata/notepad-blocks";
import { isEmptyStrataSource, sameStrataUrl, webSourceGap } from "@/lib/strata/text-sources";
import { glass } from "@/components/design-system/primitives";
import { Button } from "@/components/third-party/ui/button";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "@/components/third-party/ui/dialog";
import { cn } from "@/lib/utils";

const StrataReader = dynamic(() => import("./StrataReader").then((module) => module.StrataReader));

type Sections = StrataPageWithSections["sections"];

export function StrataSourceTab({
  pageId,
  selected,
  setSelected,
  sections,
  setSections,
  sourceDocLayout,
  localOnlyMode,
  reduceMotion,
  adding,
  onAddReady,
  onAddSources,
  importDraft,
  extraction,
}: {
  pageId: string;
  selected?: string;
  setSelected: (id: string) => void;
  sections: Sections;
  setSections: Dispatch<SetStateAction<Sections>>;
  sourceDocLayout: SourceDocLayout;
  localOnlyMode: boolean;
  reduceMotion: boolean | null;
  /** “Add sources” was chosen in another view: open an empty source and focus its type chooser. */
  adding: boolean;
  onAddReady: () => void;
  onAddSources: () => void;
  importDraft: RefObject<StrataImportDraft | null>;
  extraction: PageTextExtraction;
}) {
  // Come back to an unfinished import, unless pausing sync has taken its type away.
  const resumeMode = (): StrataSourceInputMode => {
    const unfinished = importDraft.current?.mode;

    return !unfinished || (localOnlyMode && (unfinished === "web" || unfinished === "url"))
      ? "note"
      : unfinished;
  };

  // Hydrate legacy text exactly once. A blank editor stays transient until the first edit.
  const [collection, setCollection] = useState(() => readSources(sections.raw_text));
  const [draft, setDraft] = useState(() => {
    const empty = newSource("user_text");

    // An empty source isn't saved, so rebuild the one that was open before another view. Text from
    // before sources had ids gets a new id on each visit, so there an unknown one is that text.
    const legacy = collection.nodes.length > 0 && !storedSourceCount(sections.raw_text);

    return selected && !legacy && !collection.nodes.some((node) => node.id === selected)
      ? { ...empty, id: selected }
      : empty;
  });
  const [takeFocus, setTakeFocus] = useState(false);
  // The search result just added, whose status takes focus.
  const [addedId, setAddedId] = useState<string | null>(null);
  const [showList, setShowList] = useState(false);
  const latest = useRef({ collection, raw: sections.raw_text });
  const editor = useRef<HTMLDivElement>(null);
  const { nodes } = collection;
  const active =
    nodes.find((node) => node.id === selected) ??
    (selected === draft.id ? draft : (nodes[0] ?? draft));
  const [mode, setMode] = useState(() => (isEmptyStrataSource(active) ? resumeMode() : "note"));
  const blocks = useMemo(() => blocksForSource(active, collection), [active, collection]);
  const split = sourceDocLayout === "split";
  const embed = useStrataEmbed();

  const store = useCallback(
    (result: { collection: SourceCollection; raw: Sections["raw_text"] }) => {
      latest.current = result;
      setCollection(result.collection);
      // A generation or a settings edit may have completed while an import was running.
      setSections((prev) => ({
        ...prev,
        raw_text: {
          ...prev.raw_text,
          content: result.raw.content,
          contentJson: {
            ...prev.raw_text.contentJson,
            textSources: result.collection.nodes,
            notepadBlocksByNoteId: result.collection.blocks,
          },
        },
      }));
    },
    [setSections]
  );
  const commit = useCallback(
    (change: SourceEdit) => {
      const result = editSources(latest.current.raw, latest.current.collection, change);

      if ("error" in result) {
        toast.error(result.error);

        return false;
      }
      store(result);

      return true;
    },
    [store]
  );

  const { sourcesView, start: extract, cancel: cancelExtraction } = extraction;
  const openId = sourceDocLayout === "refined" ? undefined : active.id;

  useLayoutEffect(() => {
    sourcesView.current = {
      openId,
      addText: (id, text) => {
        const result = addPageText(latest.current.raw, latest.current.collection, id, text);

        if (result && "raw" in result) store(result);

        return result;
      },
    };

    return () => {
      sourcesView.current = null;
    };
  }, [sourcesView, openId, store]);

  const open = useCallback(
    (id: string) => {
      setMode("note");
      setSelected(id);
      setShowList(false);
    },
    [setSelected]
  );
  const openEmpty = () => {
    const empty = nodes.find((node) => node.kind === "user_text" && !node.title && !node.body);
    const next = empty ?? newSource("user_text");

    if (!empty) setDraft(next);
    open(next.id);
  };
  const addNote = () => {
    openEmpty();
    requestAnimationFrame(() =>
      editor.current
        ?.querySelector<HTMLTextAreaElement>("textarea:not([data-strata-title])")
        ?.focus()
    );
  };

  // Before paint, so the previously selected source doesn't flash. Focus is asked for together with
  // the type, or the chooser would focus the type it is about to leave.
  useLayoutEffect(() => {
    if (!adding) return;
    openEmpty();
    setMode(resumeMode());
    setTakeFocus(true);
    onAddReady();
  }, [adding]);
  const focusTaken = useCallback(() => setTakeFocus(false), []);
  const statusFocused = useCallback(() => setAddedId(null), []);

  const append = useCallback(
    (added: StrataTextSourceNode[]) => {
      const found = added.length === 1 && added[0]!.kind === "web_query" ? added[0]! : null;
      const copies = latest.current.collection.nodes.filter(
        (node) => found && sameStrataUrl(node.meta?.url, found.meta?.url)
      );
      // The one that has the page's text, if any does.
      const saved = copies.find((node) => !webSourceGap(node)) ?? copies[0];

      if (saved) toast("This page is already in your sources.");
      else if (!added.length || !commit({ type: "append", nodes: added })) return;
      // A file or a link imported meanwhile doesn't use up an unfinished passage.
      if (importDraft.current?.mode === mode) importDraft.current = null;
      const opened = saved || added[0]!;

      if (found && webSourceGap(opened)) {
        setAddedId(opened.id);
        void extract(opened);
      }
      open(opened.id);
    },
    [commit, open, extract, importDraft, mode]
  );
  const move = useCallback(
    (id: string, offset: -1 | 1) => {
      commit({ type: "move", id, offset });
    },
    [commit]
  );
  const remove = (id: string) => {
    if (!commit({ type: "remove", id })) return;
    cancelExtraction(id);
    if (id === active.id) addAfterRemoval();
  };

  function addAfterRemoval() {
    const next = latest.current.collection.nodes[0] ?? newSource("user_text");

    if (!latest.current.collection.nodes.length) setDraft(next);
    open(next.id);
  }

  const list = (
    <StrataTextSourcesList
      nodes={nodes}
      activeId={active.id}
      onOpen={open}
      onNew={addNote}
      onMove={move}
      onRemove={remove}
    />
  );
  const compactList = split ? "@6xl:hidden" : "@3xl:hidden";
  const wideList = split ? "@6xl:flex" : "@3xl:flex";

  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 flex-1 gap-inline-lg",
        split && "min-h-fit flex-col @3xl:min-h-0 @3xl:flex-row"
      )}
    >
      {split && (
        <section
          aria-label="Original sources"
          className={cn(
            glass({ opaque: true }),
            "flex shrink-0 flex-col gap-stack-sm rounded-3xl p-inset-lg @3xl:hidden"
          )}
        >
          <h2 className="shrink-0 text-sm font-medium">Original sources · {nodes.length}</h2>
          <div className="max-h-64 space-y-stack-md overflow-y-auto overscroll-y-contain text-base leading-relaxed select-text">
            {nodes.length
              ? nodes.map((node) => (
                  <div key={node.id} className="space-y-stack-xs break-words">
                    {node.title && (
                      <h3 className="font-medium text-muted-foreground">{node.title}</h3>
                    )}
                    <p className="whitespace-pre-wrap">{node.body}</p>
                  </div>
                ))
              : "No sources yet."}
          </div>
        </section>
      )}
      {sourceDocLayout !== "refined" && (
        <div
          className={cn(
            "flex min-h-0 min-w-0 flex-1 gap-inline-lg",
            split && "hidden @3xl:flex @6xl:flex-[2]"
          )}
        >
          <aside className={cn("hidden min-h-0 w-64 flex-col", wideList)} aria-label="Page sources">
            {list}
          </aside>
          <div className="flex min-h-0 min-w-0 flex-1 flex-col" ref={editor}>
            <div className={cn("flex items-center justify-between gap-inline-sm", compactList)}>
              <Dialog open={showList} onOpenChange={setShowList}>
                <DialogTrigger asChild>
                  <Button variant="ghost" size="sm" className="min-h-11 rounded-full">
                    <ListTree aria-hidden />
                    Sources · {nodes.length}
                  </Button>
                </DialogTrigger>
                <DialogContent className="flex max-h-4/5 flex-col overflow-hidden p-inset-lg pt-inset-2xl">
                  <DialogTitle className="sr-only">Page sources</DialogTitle>
                  <DialogDescription className="sr-only">
                    Select, reorder or remove a source.
                  </DialogDescription>
                  {showList && list}
                </DialogContent>
              </Dialog>
              <Button variant="ghost" size="sm" className="min-h-11 rounded-full" onClick={addNote}>
                <FilePlus2 aria-hidden />
                New source
              </Button>
            </div>
            <StrataSourceInput
              source={active}
              mode={mode}
              onModeChange={setMode}
              pageId={pageId}
              localOnly={localOnlyMode}
              reduceMotion={reduceMotion}
              takeFocus={takeFocus}
              onFocusTaken={focusTaken}
              importDraft={importDraft}
              onAppendNodes={append}
              onPaste={(text) => {
                const next =
                  blocks.length === 1 && blocks[0]?.type === "text" && !blocks[0].text
                    ? [createTextBlock(text)]
                    : [...blocks, createTextBlock(text)];

                if (!commit({ type: "edit", source: active, blocks: next })) return;
                importDraft.current = null;
                open(active.id);
              }}
              remaining={STRATA_TEXT_SOURCES_MAX - nodes.length}
              notice={
                <StrataWebSourceText
                  key={active.id}
                  source={active}
                  state={extraction.states[active.id]}
                  localOnly={localOnlyMode}
                  takeFocus={addedId === active.id}
                  onFocusTaken={statusFocused}
                  onExtract={() => void extract(active)}
                />
              }
              notepad={
                <StrataNotepad
                  key={active.id}
                  pageId={pageId}
                  source={active}
                  pageLength={sections.raw_text.content.length}
                  localOnly={localOnlyMode}
                  blocks={blocks}
                  onBlocksChange={(next) => commit({ type: "edit", source: active, blocks: next })}
                  onTitleChange={(title) => commit({ type: "edit", source: active, title })}
                  onAppendNodes={append}
                  reduceMotion={reduceMotion}
                />
              }
            />
          </div>
        </div>
      )}
      {sourceDocLayout !== "raw" && (
        <StrataReader
          label={embed ? "Refined" : "Refined draft"}
          hideLabel={!!embed && !split}
          markdown={sections.refined_text.content}
          onAddSources={split ? undefined : onAddSources}
          empty={
            nodes.some((node) => node.body.trim() && webSourceGap(node) !== "link")
              ? "Generate a draft to see a cleaned-up version of your sources."
              : "Write a note or import a source to start a draft."
          }
        />
      )}
    </div>
  );
}
