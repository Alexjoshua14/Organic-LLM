"use client";

import type { ComponentProps, ReactNode } from "react";

import { glassPreview } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

/** A control in the bar: a full touch target, with the app's Lumen hover and keyboard focus. */
export const MEDIA_BAR_CONTROL =
  "relative inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-xl text-foreground/85 organic-focus organic-lumen-interactive disabled:opacity-40";

/** Where a bar sits on a page with no composer, clear of the home indicator. */
export const MEDIA_BAR_PAGE_POSITION =
  "inset-x-0 bottom-[calc(env(safe-area-inset-bottom,0px)+var(--spacing-inset-lg))] mx-auto flex w-full max-w-2xl justify-center px-inset-lg";

/** The bar's resting material: the same glass as the steer tab beside it. */
export function MediaBarSurface({ className, ...props }: Omit<ComponentProps<"div">, "children">) {
  return (
    <div
      {...props}
      aria-hidden="true"
      className={cn(
        glassPreview({ depth: "floating", border: "none", opaque: true }),
        "pointer-events-none absolute inset-0 rounded-[inherit]",
        className
      )}
      data-media-bar-surface=""
    />
  );
}

export type MediaBarShellProps = ComponentProps<"div"> & {
  /**
   * Tucked behind the composer below it: square bottom corners, and a strip of the surface the
   * composer covers. The strip is padding, so no control or focus cue is ever covered.
   */
  attached?: boolean;
  /** Replaces the resting glass. Live voice passes FluidGlass, which means the mic is open. */
  surface?: ReactNode;
  contentClassName?: string;
};

/**
 * The one shell for audio above the composer: the read-aloud player and the live voice bar.
 *
 * It owns shape, material, height and control sizing. It knows nothing about playback or calls:
 * roles, labels, state and handlers belong to the bar inside it. The surface is a layer behind the
 * controls, so its clipping never cuts off a focus cue.
 */
export function MediaBarShell({
  attached = false,
  surface,
  className,
  contentClassName,
  children,
  ...props
}: MediaBarShellProps) {
  return (
    <div
      {...props}
      className={cn(
        "pointer-events-auto relative isolate w-full min-w-0 text-foreground organic-focus-scope",
        // The tuck: `CoreInputVoiceDrawerSlot` and `VOICE_BAR_TUCK_PX` pull the composer up by it.
        attached ? "rounded-t-2xl pb-stack-sm" : "rounded-2xl",
        className
      )}
      data-media-bar-shell={attached ? "attached" : "floating"}
    >
      {surface ?? <MediaBarSurface />}
      {/* The edge is the shell's, so it holds through a handoff whatever the material. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 rounded-[inherit] border border-border/45 dark:border-white/10"
      />
      <div className={cn("relative flex min-h-11 min-w-0 items-center", contentClassName)}>
        {children}
      </div>
    </div>
  );
}
