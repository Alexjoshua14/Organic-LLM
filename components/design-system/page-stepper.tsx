"use client";

import { Button } from "@/components/third-party/ui/button";

type PageStepperProps = {
  /** Zero-based page index. */
  pageIndex: number;
  totalPages: number;
  onPageIndexChange: (pageIndex: number) => void;
  disabled?: boolean;
};

/**
 * Previous / Page X of Y / Next. The shared list pagination control (Memory lens, Settings →
 * Chats); the caller owns the page state and the surrounding `nav`.
 */
export function PageStepper({
  pageIndex,
  totalPages,
  onPageIndexChange,
  disabled = false,
}: PageStepperProps) {
  return (
    <div className="flex flex-wrap items-center gap-inline-sm">
      <Button
        aria-label="Previous page"
        disabled={disabled || pageIndex <= 0}
        size="sm"
        type="button"
        variant="outline"
        onClick={() => onPageIndexChange(Math.max(0, pageIndex - 1))}
      >
        Previous
      </Button>
      <span aria-live="polite" className="text-xs text-muted-foreground tabular-nums">
        Page {pageIndex + 1} of {totalPages}
      </span>
      <Button
        aria-label="Next page"
        disabled={disabled || pageIndex >= totalPages - 1}
        size="sm"
        type="button"
        variant="outline"
        onClick={() => onPageIndexChange(Math.min(totalPages - 1, pageIndex + 1))}
      >
        Next
      </Button>
    </div>
  );
}
