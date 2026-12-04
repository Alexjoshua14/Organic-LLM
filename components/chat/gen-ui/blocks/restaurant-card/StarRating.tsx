import { useId } from "react";

import { strokeGlowFilter } from "@/components/design-system/composition-bar";
import { cn } from "@/lib/utils";

type StarRatingProps = {
  value: number;
  className?: string;
};

const STAR =
  "M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z";

/** Lumen spilling out of a lit star: the bar stroke's glow, in Lumen's own light. */
const LUMEN_GLOW = strokeGlowFilter("rgb(var(--lumen) / 0.6)");

/**
 * Stars drawn in the app's lit-mark material (see `CompositionStroke`): a Lumen fill (the deeper
 * Lumen-family amber in light mode, for contrast), Lumen glow, and a narrow white core. A half
 * star is lit on its left half only, so the five-point shape stays readable as a rating.
 */
export function StarRating({ value, className }: StarRatingProps) {
  const clipId = useId();
  const full = Math.floor(value);
  const half = value - full >= 0.25;

  return (
    <span className={cn("inline-flex items-center gap-0.5", className)} aria-hidden>
      {Array.from({ length: 5 }).map((_, i) => {
        const lit = i < full ? "full" : i === full && half ? "half" : "off";

        return (
          <svg key={i} className="size-3.5 overflow-visible" viewBox="0 0 20 20">
            {lit === "half" ? (
              <defs>
                <clipPath id={`${clipId}-half`}>
                  {/* Left half, with room past the edges so the glow is not cut square. */}
                  <rect x="-4" y="-4" width="14" height="28" />
                </clipPath>
              </defs>
            ) : null}
            {lit !== "full" ? <path d={STAR} className="fill-muted/30" /> : null}
            {lit !== "off" ? (
              <g
                clipPath={lit === "half" ? `url(#${clipId}-half)` : undefined}
                style={{ filter: LUMEN_GLOW }}
              >
                <path d={STAR} className="fill-accent-warm dark:fill-lumen" />
                {/* The white core, as on the stroke: a smaller star at the same centre. */}
                <path d={STAR} className="origin-center scale-50 fill-white/55" />
              </g>
            ) : null}
          </svg>
        );
      })}
    </span>
  );
}
