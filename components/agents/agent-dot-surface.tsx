import type { ReactNode, Ref } from "react";

import { cn } from "@/lib/utils";

/** Both motion renderers paint into the same fixed SVG coordinate system. */
export function AgentDotSurface({
  ref,
  renderer,
  dotClassName,
  className,
  children,
}: {
  ref: Ref<SVGSVGElement>;
  renderer: "v0" | "physics";
  dotClassName?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <svg
      aria-hidden
      className={cn(
        "organic-agent-dot-grid pointer-events-none size-full text-foreground",
        dotClassName,
        className
      )}
      focusable="false"
      height="100%"
      ref={ref}
      viewBox="0 0 40 40"
      width="100%"
      data-dot-renderer={renderer}
      data-dot-tone={dotClassName ? "" : undefined}
    >
      {/* Keep the filtered drawing's bounds at the tile edge as the outer dots move.
          A tight box can leave a hard seam through the blur on partial WebKit repaints. */}
      <rect width="100%" height="100%" fill="transparent" />
      {children}
    </svg>
  );
}
