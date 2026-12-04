import { useId } from "react";

import { cn } from "@/lib/utils";

type StarRatingProps = {
  value: number;
  className?: string;
};

const STAR =
  "M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z";

type Lit = "full" | "half" | "off";

/** One star layer. A half star keeps its left half only, so the five-point shape still reads. */
function StarShape({ lit, clipId, className }: { lit: Lit; clipId: string; className?: string }) {
  return (
    <svg aria-hidden className={className} viewBox="0 0 20 20">
      {lit === "half" ? (
        <defs>
          <clipPath id={clipId}>
            <rect width="10" height="20" />
          </clipPath>
        </defs>
      ) : null}
      <path d={STAR} clipPath={lit === "half" ? `url(#${clipId})` : undefined} />
    </svg>
  );
}

/**
 * Stars lit by Lumen, the way the composer is: a flat Lumen fill (the same tone as the usage
 * panel's tracked cost) over a soft, blurred Lumen bloom behind it. No outline, core or
 * highlight; the light sits behind the shape rather than on it.
 */
export function StarRating({ value, className }: StarRatingProps) {
  const id = useId();
  const full = Math.floor(value);
  const half = value - full >= 0.25;

  return (
    <span className={cn("inline-flex items-center gap-0.5", className)} aria-hidden>
      {Array.from({ length: 5 }).map((_, i) => {
        const lit: Lit = i < full ? "full" : i === full && half ? "half" : "off";

        return (
          <span key={i} className="relative size-3.5">
            {lit !== "full" ? (
              <StarShape lit="full" clipId="" className="absolute inset-0 fill-muted/30" />
            ) : null}
            {lit !== "off" ? (
              <>
                {/* The bloom: the lit shape, enlarged, blurred and faint, behind the star. */}
                <StarShape
                  lit={lit}
                  clipId={`${id}-${i}-bloom`}
                  className="absolute inset-0 scale-150 fill-lumen opacity-40 blur-xs"
                />
                <StarShape
                  lit={lit}
                  clipId={`${id}-${i}-star`}
                  className="absolute inset-0 fill-lumen"
                />
              </>
            ) : null}
          </span>
        );
      })}
    </span>
  );
}
