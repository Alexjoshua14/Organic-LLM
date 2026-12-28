import { memo, useId } from "react";

import { cn } from "@/lib/utils";

// A contour is stable for a page, even when it moves in the library or is renamed.
// Normalized SVG coordinates keep the ink independent of the layout and theme.
export const StrataContour = memo(function StrataContour({
  seed = "",
  className,
  small = false,
}: {
  seed?: string;
  className?: string;
  small?: boolean;
}) {
  const gradientId = useId();
  const phase = Array.from(seed).reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 101, 0);
  const count = small ? 9 : 44;

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="0 0 640 240"
      preserveAspectRatio="none"
      className={cn("pointer-events-none select-none text-accent-warm", className)}
      fill="none"
    >
      <defs>
        <linearGradient
          id={gradientId}
          gradientUnits="userSpaceOnUse"
          x1="0"
          x2="640"
          y1="0"
          y2="0"
        >
          <stop offset="0" stopColor="currentColor" stopOpacity={small ? 0.6 : 0} />
          <stop offset="0.28" stopColor="currentColor" stopOpacity={0.9} />
          <stop offset="0.78" stopColor="currentColor" />
          <stop offset="1" stopColor="currentColor" stopOpacity={small ? 0.6 : 0} />
        </linearGradient>
      </defs>
      <g stroke={`url(#${gradientId})`} strokeWidth={small ? 8 : 1.25} strokeLinecap="round">
        {Array.from({ length: count }, (_, index) => {
          const t = index / (count - 1);
          const a = ((phase * 37) % 101) / 101;
          const offset = Math.sin(t * Math.PI);
          const crest = small ? 250 + 162 * a - 18 * offset : 350 - 56 * offset;
          const height = 25 + 132 * t;
          const start = small ? 78 + Math.sin(phase) * 54 : 117;
          const valley = small ? 128 + Math.cos(phase) * 65 : 139;

          return (
            <path
              key={index}
              opacity={0.48 + 0.47 * offset}
              d={`M0 ${start + 62 * t} C80 ${start - 48 + 110 * t} 110 ${valley + 38 - 62 * t} 170 ${valley + 38 - 62 * t}
              C${(170 + crest) / 2} ${valley + 38 - 62 * t} ${crest - 72} ${height} ${crest} ${height}
              C${crest + 83} ${height} ${429 + 61 * a} ${173 + 96 * t} ${532 + 38 * a} ${119 + 71 * t}
              S612 ${63 + 62 * t} 652 ${72 + 65 * t}`}
            />
          );
        })}
      </g>
    </svg>
  );
});
