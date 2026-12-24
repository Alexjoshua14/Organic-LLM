"use client";

import type { Dispatch, SetStateAction } from "react";
import type { SourceDocLayout } from "./strata-shell-model";

import { useCallback, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { FilePlus2, ListTree } from "lucide-react";
import { toast } from "sonner";

import { StrataSourceInput, type StrataSourceInputMode } from "./StrataSourceInput";
import { StrataTextSourcesList } from "./StrataTextSourcesList";
import { StrataNotepad } from "./StrataNotepad";

import {
  STRATA_TEXT_SOURCES_MAX,
  type StrataPageWithSections,
  type StrataTextSourceNode,
} from "@/lib/schemas/strata";
import {
  blocksForSource,
  editSources,
  newSource,
  readSources,
  type SourceEdit,
} from "@/lib/strata/editor-sources";
import { createTextBlock } from "@/lib/strata/notepad-blocks";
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
}: {
  pageId: string;
  selected?: string;
  setSelected: (id: string) => void;
  sections: Sections;
  setSections: Dispatch<SetStateAction<Sections>>;
  sourceDocLayout: SourceDocLayout;
  localOnlyMode: boolean;
  reduceMotion: boolean | null;
}) {
  // Hydrate legacy text exactly once. A blank editor stays transient until the first edit.
  const [collection, setCollection] = useState(() => readSources(sections.raw_text));
  const [draft, setDraft] = useState(() => newSource("user_text"));
  const [mode, setMode] = useState<StrataSourceInputMode>("note");
  const [showList, setShowList] = useState(false);
  const latest = useRef({ collection, raw: sections.raw_text });
  // Only a new note takes the caret; opening an existing one leaves focus where it is.
  const [focusRequest, setFocusRequest] = useState<object | null>(null);
  const { nodes } = collection;
  const active =
    nodes.find((node) => node.id === selected) ??
    (selected === draft.id ? draft : (nodes[0] ?? draft));
  const blocks = useMemo(() => blocksForSource(active, collection), [active, collection]);
  const split = sourceDocLayout === "split";

  const commit = useCallback(
    (change: SourceEdit) => {
      const result = editSources(latest.current.raw, latest.current.collection, change);

      if ("error" in result) {
        toast.error(result.error);

        return false;
      }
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

      return true;
    },
    [setSections]
  );

  const open = useCallback(
    (id: string) => {
      setMode("note");
      setFocusRequest(null);
      setSelected(id);
      setShowList(false);
    },
    [setSelected]
  );
  const addNote = () => {
    const empty = nodes.find((node) => node.kind === "user_text" && !node.title && !node.body);
    const next = empty ?? newSource("user_text");

    if (!empty) setDraft(next);
    open(next.id);
    setFocusRequest({});
  };
  const append = useCallback(
    (added: StrataTextSourceNode[]) => {
      if (!added.length || !commit({ type: "append", nodes: added })) return;
      open(added[0]!.id);
    },
    [commit, open]
  );
  const move = useCallback(
    (id: string, offset: -1 | 1) => {
      commit({ type: "move", id, offset });
    },
    [commit]
  );
  const remove = (id: string) => {
    if (!commit({ type: "remove", id })) return;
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
      className={cn("flex min-h-0 min-w-0 flex-1 gap-inline-lg", split && "flex-col @3xl:flex-row")}
    >
      {split && (
        <section
          aria-label="Original sources"
          className={cn(
            glass({ opaque: true }),
            "flex min-h-0 flex-1 flex-col gap-stack-sm rounded-3xl p-inset-lg @3xl:hidden"
          )}
        >
          <h2 className="shrink-0 text-sm font-medium">Original sources · {nodes.length}</h2>
          <div className="min-h-0 space-y-stack-md overflow-y-auto overscroll-y-contain text-sm leading-relaxed select-text">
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
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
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
              onAppendNodes={append}
              onPaste={(text) => {
                const next =
                  blocks.length === 1 && blocks[0]?.type === "text" && !blocks[0].text
                    ? [createTextBlock(text)]
                    : [...blocks, createTextBlock(text)];

                if (commit({ type: "edit", source: active, blocks: next })) open(active.id);
              }}
              remaining={STRATA_TEXT_SOURCES_MAX - nodes.length}
              notepad={
                <StrataNotepad
                  key={active.id}
                  pageId={pageId}
                  source={active}
                  pageLength={sections.raw_text.content.length}
                  localOnly={localOnlyMode}
                  blocks={blocks}
                  focusRequest={focusRequest}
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
          label="Refined draft"
          markdown={sections.refined_text.content}
          empty={
            nodes.some((node) => node.body.trim())
              ? "Generate a draft to see a cleaned-up version of your sources."
              : "Write a note or import a source to start a draft."
          }
        />
      )}
    </div>
  );
}
