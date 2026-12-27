import type { ReactNode } from "react";

import { glass } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

type UserMessageSurfaceProps = {
  children: ReactNode;
  /** Outer box: width and margins. */
  className?: string;
  /** The bubble: padding and corners. Corners other than `rounded-lg` also set `--cl-lumen-chip-radius`. */
  surfaceClassName?: string;
};

/**
 * What the user said, on Lumen: the engaged chip's rim in dark, its resting shadow in light. The
 * rim has a fixed size (`.user-message-lumen`), so a long message glows like a short one and a
 * thread measures nothing.
 */
export function UserMessageSurface({
  children,
  className,
  surfaceClassName,
}: UserMessageSurfaceProps) {
  return (
    <div className={cn("user-message-lumen relative", className)}>
      <span aria-hidden className="lumen-rim-backlight lumen-rim-backlight--on" />
      <div
        className={cn(
          glass({ chip: true }),
          "user-message-surface relative z-10 overflow-hidden rounded-lg",
          surfaceClassName
        )}
      >
        {children}
      </div>
    </div>
  );
}
