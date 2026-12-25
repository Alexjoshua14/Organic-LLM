"use client";

import type { ReactNode } from "react";

import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";

import { glass, caption as captionStyle } from "@/components/design-system/primitives";
import { cn } from "@/lib/utils";

/** Outer Preferences shell — stable across every tab so the tab rail never shifts. */
export const SETTINGS_SHELL_WIDTH_CLASS = "max-w-6xl";

/** Reading measure for Profile, Appearance, AI, Privacy, and similar tabs. */
export const SETTINGS_NARROW_MEASURE_CLASS = "max-w-2xl";

export function SettingsShell({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("mx-auto w-full", SETTINGS_SHELL_WIDTH_CLASS, className)}>{children}</div>
  );
}

/**
 * Sticky glass + Lumen tab rail. Width is owned by SettingsShell, not by tab content.
 *
 * The page's scroll container has no top padding. The space above the rail lives in this
 * sticky band instead, filled with the page background, so content that scrolls up is hidden
 * behind the band rather than showing through a gap above the rail. (A scroll container's own
 * top padding offsets where `sticky top-0` pins, which left a see-through strip.)
 */
export function SettingsTabRail({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className="sticky top-0 z-10 mb-stack-2xl bg-background pt-stack-2xl">
      <div className={cn(glass({ opaque: true }), "overflow-hidden rounded-xl", className)}>
        {children}
      </div>
    </div>
  );
}

export function SettingsPanel({
  children,
  measure = "narrow",
  className,
}: {
  children: ReactNode;
  measure?: "narrow" | "wide";
  className?: string;
}) {
  return (
    <div
      className={cn(
        glass({ opaque: true }),
        "rounded-2xl p-inset-lg sm:p-inset-xl",
        measure === "narrow" ? SETTINGS_NARROW_MEASURE_CLASS : "w-full",
        className
      )}
    >
      {children}
    </div>
  );
}

export function SettingsSectionHeading({
  title,
  description,
  descriptionId,
}: {
  title: string;
  description?: ReactNode;
  descriptionId?: string;
}) {
  return (
    <header className="space-y-stack-sm">
      <h2 className="font-commissioner text-xl font-light tracking-tight text-foreground">
        {title}
      </h2>
      {description ? (
        <div className={captionStyle({ className: "max-w-md" })} id={descriptionId}>
          {description}
        </div>
      ) : null}
    </header>
  );
}

export const SettingsTabsList = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.List>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.List
    ref={ref}
    className={cn(
      "mb-0 flex h-auto min-h-11 w-full select-none justify-start gap-inline-xs overflow-x-auto rounded-none bg-transparent p-inset-sm text-muted-foreground [&>button]:shrink-0",
      className
    )}
    {...props}
  />
));
SettingsTabsList.displayName = "SettingsTabsList";

/** Tab triggers with Organic Lumen focus — no focus rings. */
export const SettingsTabsTrigger = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Trigger>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Trigger
    ref={ref}
    className={cn(
      "organic-focus organic-lumen-interactive inline-flex items-center justify-center whitespace-nowrap rounded-lg px-inset-md py-inset-sm text-xs font-medium transition-colors sm:text-sm",
      "disabled:pointer-events-none disabled:opacity-50",
      "data-[state=active]:bg-background/85 data-[state=active]:text-foreground",
      "data-[state=inactive]:text-muted-foreground",
      className
    )}
    {...props}
  />
));
SettingsTabsTrigger.displayName = "SettingsTabsTrigger";

export const SettingsTabsContent = React.forwardRef<
  React.ElementRef<typeof TabsPrimitive.Content>,
  React.ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref) => (
  <TabsPrimitive.Content
    ref={ref}
    className={cn("mt-0 organic-focus rounded-sm", className)}
    {...props}
  />
));
SettingsTabsContent.displayName = "SettingsTabsContent";
