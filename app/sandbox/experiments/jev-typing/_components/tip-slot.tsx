"use client";

import type { TipEngine } from "@/lib/experiments/jev-typing/tips/engine";

import { X } from "lucide-react";

import { useTipState } from "../_lib/use-tip-engine";

import { glass } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

/**
 * The one tip on screen, above the composer. Reserves its row so a tip appearing never shifts
 * the composer under the cursor.
 */
export function TipSlot({
  engine,
  onAction,
}: {
  engine: TipEngine;
  onAction: (tipId: string, actionId: string) => void;
}) {
  const { shown } = useTipState(engine);

  return (
    <div aria-live="polite" className="flex h-9 items-end justify-center">
      {shown ? (
        <div
          key={`${shown.id}:${shown.variant}`}
          className={cn(
            glass({ border: "all" }),
            "flex items-center gap-inline-sm rounded-full py-1 pl-inset-md pr-1 text-xs text-foreground",
            "animate-in fade-in slide-in-from-bottom-1 duration-200 motion-reduce:animate-none"
          )}
        >
          <span>{shown.hint.text}</span>
          {shown.hint.actions.map((action) => (
            <button
              key={action.id}
              className="organic-focus rounded-full px-2 py-0.5 text-xs text-muted-foreground transition-colors hover:text-foreground"
              type="button"
              onClick={() => {
                onAction(shown.id, action.id);
                engine.accept(action.id);
              }}
            >
              {action.label}
            </button>
          ))}
          <button
            aria-label="Dismiss for good"
            className="organic-focus grid size-6 place-items-center rounded-full text-muted-foreground transition-colors hover:text-foreground"
            type="button"
            onClick={() => engine.dismiss()}
          >
            <X className="size-3.5" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
