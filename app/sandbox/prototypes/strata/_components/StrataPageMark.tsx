import { HardDrive } from "lucide-react";

import { strataLibraryPageGlyph } from "@/lib/strata/library-presentation";
import { cn } from "@/lib/utils";

/**
 * Distinct row mark from page metadata available in the library list.
 * Source-type detail is not on the list payload, so device vs synced and
 * the title glyph carry the signal without decorative contour ink.
 */
export function StrataPageMark({
  title,
  deviceOnly,
  className,
}: {
  title: string;
  deviceOnly: boolean;
  className?: string;
}) {
  const glyph = strataLibraryPageGlyph(title);
  const label = deviceOnly ? "On this device" : "Synced page";

  return (
    <span
      aria-hidden
      title={label}
      className={cn(
        "flex size-11 shrink-0 items-center justify-center rounded-lg border border-border/60",
        "font-commissioner text-sm font-medium tracking-tight text-foreground",
        "dark:border-border/50",
        className
      )}
    >
      {deviceOnly ? <HardDrive className="size-4 text-muted-foreground" strokeWidth={1.75} /> : glyph}
    </span>
  );
}
