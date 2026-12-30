"use client";

import { RolloverLabel } from "@coalescence-labs/design/rollover";

import { GEN_UI_FOCUS } from "./interaction";

import { cn } from "@/lib/utils";

/**
 * Gen UI's one way to reveal more: a plain text row at the end of the content it extends, so the
 * extra items continue the same list instead of opening a separate block under a chevron or a
 * disclosure triangle. Pair it with rendering the hidden items in place when `expanded`.
 */
export function GrowToggle({
  expanded,
  onToggle,
  more,
  label,
  rolling = false,
  className,
}: {
  expanded: boolean;
  onToggle: () => void;
  /** Count still hidden; the default label reads "Show N more". */
  more?: number;
  /** Collapsed label when a count does not describe it (e.g. "Show ingredients & method"). */
  label?: string;
  /** The label is a Rollover: it ripples on hover and rolls to the other wording when toggled. */
  rolling?: boolean;
  className?: string;
}) {
  const closed = label ?? `Show ${more ?? ""} more`.replace("  ", " ");
  const opened = "Show less";

  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={onToggle}
      className={cn(
        GEN_UI_FOCUS,
        "flex min-h-11 w-full cursor-pointer items-center text-left text-xs font-medium text-muted-foreground",
        className
      )}
    >
      {rolling ? (
        <RolloverLabel closed={closed} open={expanded} opened={opened} />
      ) : expanded ? (
        opened
      ) : (
        closed
      )}
    </button>
  );
}
