"use client";

import { Settings2Icon } from "lucide-react";
import { FC, useState } from "react";

import { SettingsOverlay } from "../settings/SettingsOverlay";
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
          glass(),
          "absolute right-0 z-215 grid aspect-square place-items-center rounded-bl-lg md:transition-transform",
          open && "md:translate-y-4",
          workspaceChromeHeight,
          workspaceChromeTop,
          className
        )}
      >
        <button
          aria-expanded={settingsOpen ?? false}
          aria-haspopup="dialog"
          aria-label={settingsOpen ? "Close quick settings" : "Open quick settings"}
          className="organic-focus organic-lumen-interactive group grid size-11 cursor-pointer place-content-center rounded-md border-0"
          data-quick-settings-trigger
          type="button"
          onClick={() => setSettingsOpen((open) => !open)}
        >
          <Settings2Icon
            className="transition-transform duration-200 ease-out motion-safe:group-hover:scale-110 motion-safe:group-active:scale-95"
            size={16}
          />
        </button>
      </div>
      {settingsOpen !== undefined && (
        <SettingsOverlay open={settingsOpen} onOpenChange={setSettingsOpen} />
      )}
    </>
  );
};
