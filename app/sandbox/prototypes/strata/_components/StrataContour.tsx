import { memo, useId } from "react";

import { cn } from "@/lib/utils";

const LAYERS = [-2, -1, 0, 1, 2];

// Keep each page's silhouette stable across renames and surfaces.
export const StrataContour = memo(function StrataContour({
  seed,
  className,
}: {
  seed: string;
  className?: string;
}) {
  const ink = useId();
  const hash = Array.from(seed).reduce((value, char) => (value * 31 + char.charCodeAt(0)) % 101, 0);
  const crest = 44 + (hash % 15);
  const turn = 76 + (hash % 9);

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 128 40"
      className={cn("pointer-events-none select-none text-muted-foreground", className)}
      fill="none"
    >
      <defs>
        <linearGradient id={ink}>
          <stop offset="0" stopColor="currentColor" stopOpacity="0" />
          <stop offset="0.24" stopColor="currentColor" stopOpacity="0.65" />
          <stop offset="0.72" stopColor="currentColor" stopOpacity="0.65" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0" />
        </linearGradient>
      </defs>
      <g stroke={`url(#${ink})`} strokeWidth="1" strokeLinecap="round">
        {LAYERS.map((layer) => {
          const outer = 23 + 3 * layer;
          const high = 13 + 4 * layer;
          const low = 25 + 3.5 * layer;

          return (
            <path
              key={layer}
              d={`M4 ${outer} C22 ${outer} ${crest - 14} ${high} ${crest} ${high}
                S${turn} ${low} ${turn + 12} ${low}
                S114 ${outer} 124 ${outer}`}
            />
          );
        })}
      </g>
    </svg>
  );
});
