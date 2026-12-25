"use client";

import type { ProductStory } from "../_lib/lab-state";

import { Link2, RotateCcw } from "lucide-react";
import { toast } from "sonner";

import { PRODUCT_STORIES } from "../_lib/lab-state";

import { Button } from "@/components/third-party/ui/button";
import { copyTextToClipboard } from "@/lib/clipboard/copy";

type ProductStoryPickerProps = {
  story: ProductStory | null;
  onChange: (id: string) => void;
  onReset: () => void;
};

export function ProductStoryPicker({ story, onChange, onReset }: ProductStoryPickerProps) {
  const copyLink = async () => {
    if (!story) return;
    const link = new URL(`?story=${story.id}`, window.location.href);

    if (await copyTextToClipboard(link.href)) toast.success("Original story link copied");
    else toast.error("Couldn’t copy the link. Copy the address from your browser.");
  };

  return (
    <div className="flex w-full min-w-0 items-center gap-inline-sm sm:w-auto">
      <label className="flex min-w-0 flex-1 items-center gap-inline-sm text-xs text-muted-foreground">
        <span>Story</span>
        <select
          aria-label="Product story"
          className="organic-focus organic-lumen-interactive min-h-11 min-w-0 flex-1 rounded-md border border-border/60 bg-background px-inset-sm text-xs text-foreground"
          value={story?.id ?? ""}
          onChange={(event) => onChange(event.target.value)}
        >
          <option value="">Saved setup</option>
          <optgroup label="Arcadia shell widths">
            {PRODUCT_STORIES.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </optgroup>
        </select>
      </label>
      {story ? (
        <>
          <Button
            aria-label="Copy story link"
            className="min-h-11 min-w-11 text-xs"
            title="Copy the original story link"
            type="button"
            variant="outline"
            onClick={copyLink}
          >
            <Link2 aria-hidden />
            <span className="hidden md:inline">Copy link</span>
          </Button>
          <Button
            aria-label="Reset story"
            className="min-h-11 min-w-11 text-xs"
            title="Reset story"
            type="button"
            variant="outline"
            onClick={onReset}
          >
            <RotateCcw aria-hidden />
            <span className="hidden md:inline">Reset</span>
          </Button>
        </>
      ) : null}
    </div>
  );
}
