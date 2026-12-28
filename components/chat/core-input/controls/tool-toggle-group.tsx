"use client";

import { useCoreInputControls } from "../core-input-context";

import { ComposerMemoryChip } from "./memory-chip";
import { ComposerSearchChip } from "./search-chip";

import { cn } from "@/lib/utils";

/**
 * Groups the model-facing tool toggles into one visual unit. The grid track
 * keeps spacing identical no matter how many chips land here. In the settings panel the chips
 * keep the same touch gap as the toggles beside them.
 */
export function ComposerToolToggleGroup({ className }: { className?: string }) {
  const { useCondensedLayout } = useCoreInputControls();

  return (
    <div
      className={cn(
        "grid auto-cols-max grid-flow-col items-center overflow-visible",
        useCondensedLayout ? "gap-inline-sm" : "gap-0.5",
        className
      )}
    >
      <ComposerSearchChip />
      <ComposerMemoryChip />
    </div>
  );
}
