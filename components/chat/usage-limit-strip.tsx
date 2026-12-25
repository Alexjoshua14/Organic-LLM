"use client";

import type { SpendLimitView } from "@/lib/chat/spend-limit-resume";

import { Clock } from "lucide-react";

import { cn } from "@/lib/utils";

export function UsageLimitStrip(props: {
  view: SpendLimitView;
  onWaitForMe: () => void;
  onTryNow: () => void;
  className?: string;
}) {
  const { view, onWaitForMe, onTryNow, className } = props;

  if (!view.visible) return null;

  return (
    <div
      aria-live="polite"
      className={cn(
        "flex w-full flex-col gap-stack-sm rounded-xl border border-border/50 bg-background/80 px-inset-md py-stack-sm text-sm",
        "sm:flex-row sm:items-center sm:gap-inline-md",
        className
      )}
      role="status"
    >
      <div className="flex min-w-0 flex-1 items-center gap-inline-sm">
        <Clock aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <p className="min-w-0 text-pretty leading-snug">
          <span className="font-medium text-foreground">{view.title}</span>
          {view.resumeLine ? (
            <span className="text-muted-foreground"> {view.resumeLine}</span>
          ) : null}
        </p>
      </div>
      {view.showWaitForMe || view.showTryNow ? (
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-inline-sm">
          {view.showWaitForMe ? (
            <button
              className="organic-focus organic-lumen-interactive min-h-11 rounded-md px-inset-sm text-sm font-medium text-muted-foreground hover:text-foreground disabled:opacity-50"
              disabled={view.retrying}
              type="button"
              onClick={onWaitForMe}
            >
              Wait for me
            </button>
          ) : null}
          {view.showTryNow ? (
            <button
              className="organic-focus organic-lumen-interactive min-h-11 rounded-md px-inset-sm text-sm font-medium text-foreground disabled:opacity-50"
              disabled={view.retrying}
              type="button"
              onClick={onTryNow}
            >
              {view.retrying ? "Trying…" : "Try now"}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
