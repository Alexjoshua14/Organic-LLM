"use client";

import { Settings2Icon } from "lucide-react";
import { FC, useState } from "react";

import { ThemeSwitch } from "../shared/theme-switch";
import { SettingsOverlay } from "../settings/SettingsOverlay";
import { GuideTrigger } from "../onboarding/guide-trigger";
import { UsageOverlay } from "../usage/usage-overlay";
import { glass } from "../design-system/primitives";
import { useSidebar } from "../third-party/ui/sidebar";

import { cn } from "@/lib/utils";
import { workspaceChromeHeight, workspaceChromeTop } from "@/lib/layout/nav-chrome";

type ControlClusterProps = {
  className?: string;
  classNames?: string[];
};

export const ControlCluster: FC<ControlClusterProps> = ({ className }) => {
  // The settings sheet owns other dialogs. Mount on first use and keep them through close.
  const [settingsOpen, setSettingsOpen] = useState<boolean>();
  const { open } = useSidebar();

  return (
    <>
      <div
        className={cn(
          "control-cluster sidebar-motion",
          `${glass()} absolute ${open ? "md:translate-y-4" : ""} right-0 z-215 flex w-auto items-center justify-center gap-inline-xs rounded-bl-lg px-inset-sm md:transition-transform`,
          workspaceChromeHeight,
          workspaceChromeTop,
          className
        )}
      >
        <GuideTrigger className="min-w-8 w-8 h-8" />
        <UsageOverlay triggerClassName="min-w-8 w-8 h-8" />
        <button
          aria-expanded={settingsOpen ?? false}
          aria-label={settingsOpen ? "Close quick settings" : "Open quick settings"}
          className="organic-focus organic-lumen-interactive group size-8 min-w-8 grid cursor-pointer place-content-center rounded-md border-0"
          type="button"
          onClick={() => setSettingsOpen((open) => !open)}
        >
          <Settings2Icon
            className="transition-transform duration-200 ease-out motion-safe:group-hover:scale-110 motion-safe:group-active:scale-95"
            size={16}
          />
        </button>
        <div className="grid h-8 w-8 place-content-center">
          <ThemeSwitch variant="compact" />
        </div>
      </div>
      {settingsOpen !== undefined && (
        <SettingsOverlay open={settingsOpen} onOpenChange={setSettingsOpen} />
      )}
    </>
  );
};
