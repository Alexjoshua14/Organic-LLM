"use client";

import type { ReactNode } from "react";

import { ChevronDown } from "lucide-react";

import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/third-party/ui/collapsible";
import { cn } from "@/lib/utils";

/**
 * One Guide item that keeps its details folded away: the title reads at a glance, the rest
 * opens on request. Hover changes the text only; focus is the shared Lumen glow, per `docs/design/focus-feedback.md`.
 */
export function GuideDisclosure({
  title,
  children,
  className,
}: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Collapsible className={cn("group/disclosure", className)}>
      <CollapsibleTrigger className="organic-focus flex min-h-11 w-full cursor-pointer items-center justify-between gap-inline-sm rounded-sm text-left text-sm text-foreground transition-colors hover:text-foreground/80">
        {title}
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/disclosure:rotate-180 motion-reduce:transition-none"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="pb-stack-sm text-xs leading-relaxed text-muted-foreground">
        {children}
      </CollapsibleContent>
    </Collapsible>
  );
}
