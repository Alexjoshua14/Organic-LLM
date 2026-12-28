"use client";

import type { StrataTextSourceNode } from "@/lib/schemas/strata";

import { useState } from "react";
import { FilePlus2 } from "lucide-react";

import { StrataTextSourceCard } from "./StrataTextSourceCard";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/third-party/ui/dialog";
import { Button } from "@/components/third-party/ui/button";
import { untitledStrataSource } from "@/lib/strata/text-sources";

export function StrataTextSourcesList({
  nodes,
  activeId,
  onOpen,
  onNew,
  onMove,
  onRemove,
}: {
  nodes: StrataTextSourceNode[];
  activeId: string;
  onOpen: (id: string) => void;
  onNew: () => void;
  onMove: (id: string, dir: -1 | 1) => void;
  onRemove: (id: string) => void;
}) {
  const [removing, setRemoving] = useState<StrataTextSourceNode | null>(null);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-stack-sm">
      <div className="flex shrink-0 items-center justify-between gap-inline-sm pl-inset-md">
        <h2 className="text-sm font-medium">
          Sources <span className="tabular-nums text-muted-foreground">{nodes.length}</span>
        </h2>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11 rounded-full text-xs"
          onClick={onNew}
        >
          <FilePlus2 aria-hidden />
          New source
        </Button>
      </div>
      {nodes.length ? (
        <ol className="min-h-0 space-y-stack-sm overflow-y-auto overscroll-y-contain pb-inset-md">
          {nodes.map((source, index) => (
            <StrataTextSourceCard
              key={source.id}
              source={source}
              index={index}
              total={nodes.length}
              active={source.id === activeId}
              onOpen={onOpen}
              onMove={onMove}
              onRemove={setRemoving}
            />
          ))}
        </ol>
      ) : (
        <p className="px-inset-md text-sm leading-relaxed text-muted-foreground">
          Write a note or import text. Your sources will appear here in the order Strata reads them.
        </p>
      )}
      <Dialog
        open={Boolean(removing)}
        onOpenChange={(open) => {
          if (!open) setRemoving(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove this source?</DialogTitle>
            <DialogDescription className="break-words">
              “{removing?.title.trim() || untitledStrataSource(removing?.kind ?? "user_text")}” will
              be removed from the page. Existing drafts will stay as they are.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoving(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (removing) onRemove(removing.id);
                setRemoving(null);
              }}
            >
              Remove
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
