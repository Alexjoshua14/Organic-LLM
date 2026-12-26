"use client";

import { RippleText } from "@/components/design-system/ripple-text";

/**
 * Organic's progress line. Each new step ripples in and settles to plain text; a line without a
 * `rippleKey` (Stage's own label) stays still. See docs/design/jev-stage.md (Text ripple).
 */
export function JevStageStatus({
  text,
  rippleKey,
  working,
  className,
}: {
  text: string;
  rippleKey?: string;
  working: boolean;
  className: string;
}) {
  return (
    <p aria-live={working ? undefined : "polite"} className={className} title={text}>
      {rippleKey ? (
        <RippleText className="inline-block max-w-full" rippleKey={rippleKey} text={text} />
      ) : (
        <span className="inline-block max-w-full">{text}</span>
      )}
    </p>
  );
}
