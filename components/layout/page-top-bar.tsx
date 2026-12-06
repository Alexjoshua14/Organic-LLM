import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";
import { pageTopBarInsets, triggerInsetY, triggerRowAlignY } from "@/lib/layout/nav-chrome";

type PageTopBarLayout = "split" | "stacked";

/** The second row of the workspace chrome, aligned to the corner controls. */
export function PageNavRow({ className, ...props }: ComponentProps<"header">) {
  return (
    <header
      {...props}
      data-page-nav-row=""
      className={cn(
        "page-nav-row organic-focus-scope flex min-w-0 items-center justify-between gap-inline-sm",
        className
      )}
    />
  );
}

type PageTopBarProps = {
  title: ReactNode;
  leading?: ReactNode;
  /** Shown above the title when `layout="stacked"` (e.g. breadcrumbs). */
  eyebrow?: ReactNode;
  trailing?: ReactNode;
  className?: string;
  /** Clears global sidebar trigger / safe-area on full-bleed pages. */
  withTopClearance?: boolean;
  /** Reserve horizontal space for sidebar and global controls. */
  withSideClearance?: boolean;
  /** Bottom border under the header bar. */
  withBorder?: boolean;
  /** `split`: leading | centered title | trailing. `stacked`: eyebrow + title top-left. */
  layout?: PageTopBarLayout;
};

export function PageTopBar({
  title,
  leading,
  eyebrow,
  trailing,
  className,
  withTopClearance = false,
  withSideClearance = true,
  withBorder = false,
  layout = "split",
}: PageTopBarProps) {
  const borderClass = withBorder ? "border-b border-border/60" : undefined;

  if (layout === "stacked") {
    return (
      <div className={cn("w-full", borderClass, withSideClearance && pageTopBarInsets, className)}>
        <div
          className={cn(
            "flex w-full items-center justify-between",
            withTopClearance ? triggerRowAlignY : "py-3"
          )}
        >
          <div className="flex min-w-0 flex-1 items-center">{eyebrow}</div>
          <div className="flex min-w-0 shrink-0 items-center justify-end">
            {trailing ?? <span aria-hidden className="w-20" />}
          </div>
        </div>
        <div className="pt-1 pb-3">
          <h1 className="text-lg font-semibold tracking-tight text-foreground md:text-xl">
            {title}
          </h1>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "flex w-full items-center justify-between py-3",
        borderClass,
        withSideClearance && pageTopBarInsets,
        withTopClearance && triggerInsetY,
        className
      )}
    >
      <div className="flex min-w-0 items-center">{leading}</div>
      <h1 className="text-lg font-semibold text-foreground">{title}</h1>
      <div className="flex min-w-0 items-center justify-end">
        {trailing ?? <span aria-hidden className="w-20" />}
      </div>
    </div>
  );
}
