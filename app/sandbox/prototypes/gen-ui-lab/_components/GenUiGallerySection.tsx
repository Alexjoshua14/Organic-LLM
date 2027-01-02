"use client";

import type { ReactNode } from "react";

import { isStrataBlockType } from "@/lib/schemas/gen-ui/strata-page";
import { cn } from "@/lib/utils";

type GenUiGallerySectionProps = {
  active: boolean;
  archetype: string;
  children: ReactNode;
  className?: string;
  /**
   * Controls that belong to this page only. They scroll with the page and sit above the centred
   * content, so a taller or shorter component never moves them, and they never outlive the page.
   */
  header?: ReactNode;
  registerRef: (node: HTMLElement | null) => void;
};

/**
 * One full snap page in the gallery — Reforge-inspired inset on inactive neighbors.
 */
export function GenUiGallerySection({
  active,
  archetype,
  children,
  className,
  header,
  registerRef,
}: GenUiGallerySectionProps) {
  return (
    <article
      ref={registerRef}
      data-archetype={archetype}
      className={cn(
        "gen-ui-gallery-section min-h-full snap-start snap-always flex w-full flex-col",
        className
      )}
    >
      {header ? (
        <div
          className={cn(
            "mx-auto w-full shrink-0 px-inset-sm pt-inset-lg",
            archetype === "strata-page" ? "max-w-7xl" : "max-w-2xl"
          )}
        >
          {header}
        </div>
      ) : null}
      <div className="flex w-full flex-1 items-start justify-center sm:items-center">
        <div
          className={cn(
            "mx-auto w-full max-w-2xl motion-safe:transition-[transform,padding,opacity] motion-safe:duration-500 motion-safe:ease-[cubic-bezier(0.23,1,0.32,1)]",
            isStrataBlockType(archetype) && "flex min-w-0 flex-col self-stretch",
            archetype === "strata-page" && "max-w-7xl",
            active
              ? "scale-100 px-inset-sm py-inset-lg opacity-100"
              : "scale-[0.94] px-inset-xl py-10 opacity-70 sm:px-10"
          )}
        >
          {children}
        </div>
      </div>
    </article>
  );
}
