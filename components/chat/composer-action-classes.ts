import { glass } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

/** The first HTML and live controls share their resting surfaces without loading the editor. */
export function composerLumenButtonClasses(engaged: boolean, className?: string) {
  return cn(
    "composer-tool-chip relative z-10 box-border size-8 min-w-8 p-0 shrink-0 rounded-md border border-transparent ring-1 ring-transparent",
    "motion-safe:transition-[color,opacity] motion-safe:duration-200",
    "motion-safe:ease-[cubic-bezier(0.25,0.46,0.45,0.94)]",
    "hover:text-foreground focus-visible:text-foreground dark:focus-visible:text-foreground hover:bg-transparent dark:hover:bg-transparent",
    engaged
      ? cn(glass({ chip: true }), "composer-tool-chip-active font-medium text-foreground")
      : "text-muted-foreground/50 dark:text-muted-foreground/70",
    className
  );
}
